"""AI settings per use case: admin-only API, overrides without restart, audit log, adapters, usage."""

import json
import uuid

import httpx
import pytest

from app.cli import create_admin
from app.config import settings
from app.models.models import AISetting, AISettingAudit, AIUsage
from app.services import llm_client, vision_ocr
from app.services.ai import config as ai_config
from app.services.ai.config import UseCase, resolve

SENTINEL_KEY = "gsk_SENTINEL_never_show_me_1234567890"
ADMIN_PASSWORD = "admin-password-123456"


@pytest.fixture(autouse=True)
def clean_ai_tables(db_session):
    def wipe():
        db_session.rollback()
        for model in (AISetting, AISettingAudit, AIUsage):
            db_session.query(model).delete()
        db_session.commit()
        ai_config.invalidate()

    wipe()
    yield
    wipe()


def _login(client, email, password):
    res = client.post("/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _register(client, role):
    email = f"{role.lower()}-{uuid.uuid4().hex[:8]}@example.com"
    res = client.post(
        "/auth/register", json={"name": f"Pengguna {role}", "email": email, "password": "Password123!", "role": role}
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.fixture
def admin(client):
    email = f"admin-{uuid.uuid4().hex[:8]}@example.com"
    create_admin(email, "Admin Uji", ADMIN_PASSWORD)
    return _login(client, email, ADMIN_PASSWORD)


# ---------------------------------------------------------------------------
# Who may do what
# ---------------------------------------------------------------------------

ENDPOINTS = [
    ("get", "/admin/ai/settings", None),
    ("put", "/admin/ai/settings/GRADING", {}),
    ("delete", "/admin/ai/settings/GRADING", None),
    ("post", "/admin/ai/settings/GRADING/test", None),
    ("get", "/admin/ai/usage", None),
    ("get", "/admin/ai/audit", None),
]


@pytest.mark.parametrize("method,path,body", ENDPOINTS)
def test_admin_endpoints_refuse_anonymous_dosen_and_mahasiswa(client, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert getattr(client, method)(path, **kwargs).status_code == 401
    for role in ("DOSEN", "MAHASISWA"):
        res = getattr(client, method)(path, headers=_register(client, role), **kwargs)
        assert res.status_code == 403, (role, path)


def test_public_register_cannot_create_an_admin(client):
    res = client.post(
        "/auth/register",
        json={"name": "Calon Admin", "email": "calon.admin@example.com", "password": "Password123!", "role": "ADMIN"},
    )
    assert res.status_code == 400


def test_create_admin_command_rules(db_session):
    email = f"cli-{uuid.uuid4().hex[:8]}@example.com"
    with pytest.raises(ValueError, match="minimal"):
        create_admin(email, "Admin", "pendek")
    with pytest.raises(ValueError, match="Email"):
        create_admin("bukan-email", "Admin", ADMIN_PASSWORD)
    assert create_admin(email, "Admin", ADMIN_PASSWORD)
    with pytest.raises(ValueError, match="sudah terdaftar"):
        create_admin(email, "Admin Lain", ADMIN_PASSWORD)


def test_admin_cannot_use_upload_or_student_endpoints_by_accident(client, admin):
    # An admin is not a lecturer: lecturer-only endpoints stay closed to the role.
    assert client.post("/classes", headers=admin, json={"name": "Kelas"}).status_code == 403


# ---------------------------------------------------------------------------
# Reading settings: environment defaults, never a key
# ---------------------------------------------------------------------------


def test_settings_show_defaults_and_never_a_key_value(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SENTINEL_KEY)
    res = client.get("/admin/ai/settings", headers=admin)
    assert res.status_code == 200
    assert SENTINEL_KEY not in res.text
    by_case = {u["useCase"]: u for u in res.json()["useCases"]}
    assert set(by_case) == {"GRADING", "OCR_VISION", "EMBEDDING"}
    grading = by_case["GRADING"]
    assert grading["effective"]["provider"] == settings.LLM_PROVIDER
    assert grading["overrides"]["model"] is None
    groq = next(p for p in grading["providers"] if p["id"] == "groq")
    assert groq == {"id": "groq", "external": True, "keyInstalled": True}
    assert next(p for p in grading["providers"] if p["id"] == "ollama")["external"] is False
    assert "disamarkan" in grading["externalWarning"]
    assert "FOTO" in by_case["OCR_VISION"]["externalWarning"]


def test_key_status_is_no_when_not_installed(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    grading = client.get("/admin/ai/settings", headers=admin).json()["useCases"][0]
    assert next(p for p in grading["providers"] if p["id"] == "groq")["keyInstalled"] is False


# ---------------------------------------------------------------------------
# Saving: applies at once, audited, validated
# ---------------------------------------------------------------------------


def test_saved_override_applies_without_restart_and_is_audited(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    assert resolve(UseCase.GRADING).model == "model-env"

    res = client.put("/admin/ai/settings/GRADING", headers=admin, json={"model": "model-admin", "max_retries": 3})
    assert res.status_code == 200, res.text
    assert sorted(res.json()["changed"]) == ["max_retries", "model"]

    cfg = resolve(UseCase.GRADING)
    assert (cfg.model, cfg.max_retries) == ("model-admin", 3)
    assert cfg.provider == settings.LLM_PROVIDER  # not overridden: still the environment's

    audit = client.get("/admin/ai/audit", headers=admin).json()["entries"]
    assert len(audit) == 1
    assert audit[0]["changedBy"] == "Admin Uji"
    assert audit[0]["useCase"] == "GRADING"
    assert audit[0]["changes"]["model"] == {"old": None, "new": "model-admin"}
    assert audit[0]["changedAt"]

    # Changing again records old -> new; saving the same values again records nothing.
    client.put("/admin/ai/settings/GRADING", headers=admin, json={"model": "model-baru", "max_retries": 3})
    again = client.put("/admin/ai/settings/GRADING", headers=admin, json={"model": "model-baru", "max_retries": 3})
    assert again.json()["changed"] == []
    audit = client.get("/admin/ai/audit", headers=admin).json()["entries"]
    assert len(audit) == 2
    assert audit[0]["changes"] == {"model": {"old": "model-admin", "new": "model-baru"}}


def test_reset_returns_to_environment_and_is_audited(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    client.put("/admin/ai/settings/GRADING", headers=admin, json={"model": "model-admin"})
    res = client.delete("/admin/ai/settings/GRADING", headers=admin)
    assert res.status_code == 200
    assert resolve(UseCase.GRADING).model == "model-env"
    latest = client.get("/admin/ai/audit", headers=admin).json()["entries"][0]
    assert latest["changes"]["model"] == {"old": "model-admin", "new": None}


def test_environment_still_fills_fields_the_database_leaves_empty(client, admin, monkeypatch):
    client.put("/admin/ai/settings/GRADING", headers=admin, json={"model": "m"})
    monkeypatch.setattr(settings, "LLM_TIMEOUT_SECONDS", 77.0)
    assert resolve(UseCase.GRADING).timeout_seconds == 77.0


@pytest.mark.parametrize(
    "use_case,body,fragment",
    [
        ("GRADING", {"provider": "openai"}, "tidak didukung"),
        ("GRADING", {"provider": "groq"}, "API key groq belum terpasang"),
        ("EMBEDDING", {"provider": "groq"}, "tidak didukung"),
        ("OCR_VISION", {"provider": "gemini"}, "tidak didukung"),
        ("GRADING", {"timeout_seconds": 1}, "Timeout"),
        ("GRADING", {"max_retries": 99}, "Jumlah ulang"),
        ("GRADING", {"max_prompt_tokens": -5}, "Batas token"),
        ("GRADING", {"reasoning_effort": "extreme"}, "Reasoning"),
        ("GRADING", {"model": "dua kata"}, "Nama model"),
        ("GRADING", {"fallback_enabled": True}, "model cadangan"),
        ("GRADING", {"model": "a", "fallback_enabled": True, "fallback_model": "a"}, "berbeda"),
        ("OCR_VISION", {"fallback_enabled": True, "fallback_model": "x"}, "draf penilaian"),
        ("GRADING", {"input_cost_per_mtok": -1}, "Tarif"),
    ],
)
def test_invalid_settings_are_refused_and_nothing_is_saved(client, admin, monkeypatch, use_case, body, fragment):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    res = client.put(f"/admin/ai/settings/{use_case}", headers=admin, json=body)
    assert res.status_code == 422
    assert fragment.lower() in res.json()["detail"].lower()
    assert client.get("/admin/ai/audit", headers=admin).json()["entries"] == []


def test_unknown_field_and_unknown_use_case_are_refused(client, admin):
    assert client.put("/admin/ai/settings/GRADING", headers=admin, json={"api_key": "x"}).status_code == 422
    assert client.put("/admin/ai/settings/CHAT", headers=admin, json={}).status_code == 404


def test_external_provider_can_be_chosen_when_its_key_is_installed(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", SENTINEL_KEY)
    res = client.put("/admin/ai/settings/GRADING", headers=admin, json={"provider": "groq", "model": "m-groq"})
    assert res.status_code == 200, res.text
    cfg = resolve(UseCase.GRADING)
    assert (cfg.provider, cfg.model, cfg.external) == ("groq", "m-groq", True)
    assert SENTINEL_KEY not in res.text
    row = client.get("/admin/ai/audit", headers=admin).text
    assert SENTINEL_KEY not in row


def test_provider_without_model_uses_that_providers_default_model(db_session, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_MODEL", "groq-default")
    db_session.add(AISetting(use_case="GRADING", provider="groq"))
    db_session.commit()
    ai_config.invalidate()
    assert resolve(UseCase.GRADING).model == "groq-default"


# ---------------------------------------------------------------------------
# Cache
# ---------------------------------------------------------------------------


def test_cache_holds_until_invalidated_or_expired(db_session, monkeypatch):
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    assert resolve(UseCase.GRADING).model == "model-env"  # loads and caches "no override"

    db_session.add(AISetting(use_case="GRADING", model="model-db"))
    db_session.commit()
    assert resolve(UseCase.GRADING).model == "model-env"  # still cached

    ai_config.invalidate()
    assert resolve(UseCase.GRADING).model == "model-db"

    db_session.query(AISetting).delete()
    db_session.commit()
    assert resolve(UseCase.GRADING).model == "model-db"  # cached again
    monkeypatch.setattr(ai_config, "CACHE_TTL_SECONDS", 0.0)  # entry expires
    assert resolve(UseCase.GRADING).model == "model-env"


def test_unreadable_database_falls_back_to_environment(monkeypatch):
    def boom():
        raise RuntimeError("database down")

    monkeypatch.setattr(ai_config, "_load_overrides", boom)
    ai_config.invalidate()
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    assert resolve(UseCase.GRADING).model == "model-env"


# ---------------------------------------------------------------------------
# Adapters follow the saved configuration
# ---------------------------------------------------------------------------


def _fake_http(monkeypatch, handler):
    real = llm_client.httpx.AsyncClient
    monkeypatch.setattr(
        llm_client.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw)
    )


def _ollama_ok(request):
    body = json.loads(request.content)
    lines = [
        {"message": {"content": '{"ok": true}'}, "done": False},
        {"message": {"content": ""}, "done": True, "prompt_eval_count": 10, "eval_count": 4, "model": body["model"]},
    ]
    return httpx.Response(200, text="\n".join(json.dumps(x) for x in lines))


@pytest.mark.asyncio
async def test_grading_call_uses_the_model_an_admin_saved(db_session, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    seen: list[str] = []

    def handler(request):
        seen.append(json.loads(request.content)["model"])
        return _ollama_ok(request)

    _fake_http(monkeypatch, handler)
    assert (await llm_client.chat_json("s", "u")).model == "model-env"

    db_session.add(AISetting(use_case="GRADING", model="model-admin"))
    db_session.commit()
    ai_config.invalidate()
    assert (await llm_client.chat_json("s", "u")).model == "model-admin"
    assert seen == ["model-env", "model-admin"]


@pytest.mark.asyncio
async def test_disabled_grading_fails_the_draft_with_a_clear_message(db_session, monkeypatch):
    db_session.add(AISetting(use_case="GRADING", enabled=False))
    db_session.commit()
    ai_config.invalidate()

    def handler(request):
        assert request.url.path == "/api/tags", "no model may be called while the use case is off"
        return httpx.Response(200, json={"models": []})

    _fake_http(monkeypatch, handler)
    with pytest.raises(llm_client.LLMUnavailableError, match="dinonaktifkan"):
        await llm_client.chat_json("s", "u")
    status = await llm_client.check_health()
    assert status["ready"] is False and status["enabled"] is False


@pytest.mark.asyncio
async def test_fallback_uses_another_model_of_the_same_provider_only_when_enabled(db_session, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "utama")
    monkeypatch.setattr(settings, "GROQ_API_KEY", SENTINEL_KEY)  # an external key exists: must still not be used
    hosts: list[str] = []
    models: list[str] = []

    def handler(request):
        hosts.append(request.url.host)
        model = json.loads(request.content)["model"]
        models.append(model)
        if model == "utama":
            return httpx.Response(404, text="model 'utama' not found, try pulling it first")
        return _ollama_ok(request)

    _fake_http(monkeypatch, handler)

    # Off by default: the failure surfaces, no second model is tried.
    with pytest.raises(llm_client.LLMUnavailableError):
        await llm_client.chat_json("s", "u")
    assert models == ["utama"]

    db_session.add(AISetting(use_case="GRADING", fallback_enabled=True, fallback_model="cadangan"))
    db_session.commit()
    ai_config.invalidate()
    models.clear()
    result = await llm_client.chat_json("s", "u")
    assert (result.provider, result.model) == ("ollama", "cadangan")
    assert models == ["utama", "cadangan"]
    assert hosts and "api.groq.com" not in hosts


@pytest.mark.asyncio
async def test_a_failing_provider_never_falls_back_to_an_external_one(monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "LLM_MAX_RETRIES", 0)
    monkeypatch.setattr(settings, "GROQ_API_KEY", SENTINEL_KEY)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", SENTINEL_KEY)
    hosts: list[str] = []

    def handler(request):
        hosts.append(request.url.host)
        raise httpx.ConnectError("mati", request=request)

    _fake_http(monkeypatch, handler)
    with pytest.raises(llm_client.LLMUnavailableError):
        await llm_client.chat_json("s", "u")
    assert hosts and all(h not in ("api.groq.com", "generativelanguage.googleapis.com") for h in hosts)


def test_prompt_token_budget_follows_the_saved_settings(db_session, monkeypatch):
    from app.services import evaluator_service as ev

    monkeypatch.setattr(settings, "LLM_MAX_PROMPT_TOKENS", None)
    monkeypatch.setattr(settings, "LLM_PROVIDER", "groq")
    assert ev.prompt_token_budget() == ev.GROQ_DEFAULT_PROMPT_TOKENS
    db_session.add(AISetting(use_case="GRADING", max_prompt_tokens=1234))
    db_session.commit()
    ai_config.invalidate()
    assert ev.prompt_token_budget() == 1234


# ---------------------------------------------------------------------------
# OCR vision and embedding use cases
# ---------------------------------------------------------------------------


def test_ocr_vision_can_be_switched_off_and_on_from_the_database(db_session, monkeypatch):
    monkeypatch.setattr(settings, "OCR_VISION_PROVIDER", "ollama")
    assert vision_ocr.is_configured() is True
    db_session.add(AISetting(use_case="OCR_VISION", enabled=False))
    db_session.commit()
    ai_config.invalidate()
    assert vision_ocr.is_configured() is False

    db_session.query(AISetting).delete()
    db_session.commit()
    monkeypatch.setattr(settings, "OCR_VISION_PROVIDER", "none")
    ai_config.invalidate()
    assert vision_ocr.is_configured() is False  # "none" in the environment means off ...
    db_session.add(AISetting(use_case="OCR_VISION", enabled=True, provider="ollama", model="vlm-admin"))
    db_session.commit()
    ai_config.invalidate()
    assert vision_ocr.is_configured() is True  # ... until an admin turns it on
    assert vision_ocr.model_name() == "vlm-admin"


@pytest.mark.asyncio
async def test_vision_call_uses_saved_model_and_records_usage(db_session, monkeypatch):
    import io

    from PIL import Image

    monkeypatch.setattr(settings, "OCR_VISION_PROVIDER", "ollama")
    db_session.add(AISetting(use_case="OCR_VISION", model="vlm-admin"))
    db_session.commit()
    ai_config.invalidate()
    seen: list[str] = []

    def handler(request):
        seen.append(json.loads(request.content)["model"])
        return httpx.Response(
            200, json={"message": {"content": "teks halaman"}, "prompt_eval_count": 300, "eval_count": 20}
        )

    real = httpx.AsyncClient
    monkeypatch.setattr(
        vision_ocr.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw)
    )
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buf, format="PNG")
    out = await vision_ocr.transcribe(buf.getvalue())
    assert (out.text, out.model, seen) == ("teks halaman", "vlm-admin", ["vlm-admin"])

    row = db_session.query(AIUsage).filter(AIUsage.use_case == "OCR_VISION").one()
    assert (row.model, row.prompt_tokens, row.completion_tokens, row.success) == ("vlm-admin", 300, 20, True)


@pytest.mark.asyncio
async def test_disabled_embedding_raises_so_retrieval_uses_lexical_mode(db_session, monkeypatch):
    from app.services import embedding_service
    from app.services.embedding_service import EmbeddingProviderUnavailableError, generate_embeddings_batch

    monkeypatch.setattr(embedding_service, "_is_test_env", lambda allow_mock: False)  # behave like production

    db_session.add(AISetting(use_case="EMBEDDING", enabled=False))
    db_session.commit()
    ai_config.invalidate()
    with pytest.raises(EmbeddingProviderUnavailableError, match="dinonaktifkan"):
        await generate_embeddings_batch(["teks"], allow_mock=False)


# ---------------------------------------------------------------------------
# Usage summary and cost
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_usage_is_recorded_per_call_and_summarised_with_cost(client, admin, monkeypatch, db_session):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "OLLAMA_MODEL", "model-env")
    _fake_http(monkeypatch, _ollama_ok)
    await llm_client.chat_json("s", "u")
    await llm_client.chat_json("s", "u")

    res = client.get("/admin/ai/usage?days=30", headers=admin).json()
    row = next(r for r in res["rows"] if r["useCase"] == "GRADING")
    assert (row["calls"], row["failedCalls"], row["promptTokens"], row["completionTokens"]) == (2, 0, 20, 8)
    assert row["model"] == "model-env" and row["estimatedCost"] is None  # no tariff entered yet

    client.put(
        "/admin/ai/settings/GRADING", headers=admin, json={"input_cost_per_mtok": 1.0, "output_cost_per_mtok": 2.0}
    )
    row = next(r for r in client.get("/admin/ai/usage", headers=admin).json()["rows"] if r["useCase"] == "GRADING")
    assert row["estimatedCost"] == round(20 / 1e6 * 1.0 + 8 / 1e6 * 2.0, 4)


def test_usage_outside_the_window_is_not_counted(client, admin, db_session):
    from datetime import timedelta

    from app.models.models import utc_now

    db_session.add(
        AIUsage(use_case="GRADING", provider="ollama", model="lama", created_at=utc_now() - timedelta(days=31))
    )
    db_session.add(
        AIUsage(use_case="GRADING", provider="ollama", model="baru", created_at=utc_now() - timedelta(days=2))
    )
    db_session.commit()
    rows = client.get("/admin/ai/usage?days=30", headers=admin).json()["rows"]
    assert [r["model"] for r in rows] == ["baru"]


@pytest.mark.asyncio
async def test_failed_call_is_counted_as_failed(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "LLM_MAX_RETRIES", 0)

    def handler(request):
        raise httpx.ConnectError("mati", request=request)

    _fake_http(monkeypatch, handler)
    with pytest.raises(llm_client.LLMUnavailableError):
        await llm_client.chat_json("s", "u")
    row = client.get("/admin/ai/usage", headers=admin).json()["rows"][0]
    assert (row["calls"], row["failedCalls"]) == (1, 1)


# ---------------------------------------------------------------------------
# Connection test
# ---------------------------------------------------------------------------


def test_connection_test_reports_latency_on_success(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "ollama")
    _fake_http(monkeypatch, _ollama_ok)
    res = client.post("/admin/ai/settings/GRADING/test", headers=admin).json()
    assert res["ok"] is True and res["error"] is None
    assert isinstance(res["latencyMs"], int) and res["latencyMs"] >= 0
    assert res["provider"] == "ollama"


def test_connection_test_reports_the_error_and_hides_keys(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "groq")
    monkeypatch.setattr(settings, "GROQ_API_KEY", SENTINEL_KEY)
    monkeypatch.setattr(settings, "LLM_MAX_RETRIES", 0)

    def handler(request):
        return httpx.Response(401, text=f"bad key {SENTINEL_KEY}")

    _fake_http(monkeypatch, handler)
    res = client.post("/admin/ai/settings/GRADING/test", headers=admin)
    body = res.json()
    assert body["ok"] is False and "401" in body["error"]
    assert SENTINEL_KEY not in res.text


def test_connection_test_without_key_does_not_call_out(client, admin, monkeypatch):
    monkeypatch.setattr(settings, "LLM_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")

    def handler(request):
        raise AssertionError("no request without a key")

    _fake_http(monkeypatch, handler)
    body = client.post("/admin/ai/settings/GRADING/test", headers=admin).json()
    assert body["ok"] is False and "belum terpasang" in body["error"]


def test_connection_test_for_disabled_use_case(client, admin):
    client.put("/admin/ai/settings/EMBEDDING", headers=admin, json={"enabled": False})
    body = client.post("/admin/ai/settings/EMBEDDING/test", headers=admin).json()
    assert body["ok"] is False and "dinonaktifkan" in body["error"]


# ---------------------------------------------------------------------------
# Every draft records the prompt version and the model that wrote it; output is still guarded
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_evaluation_records_prompt_version_provider_model_and_guards_output(monkeypatch):
    from app.services.evaluator_service import PROMPT_VERSION, evaluate_submission
    from tests.test_ai_pipeline import ANSWER, CRITERIA

    monkeypatch.setenv("TEST_MOCK_LLM", "false")

    async def fake_chat_json(system, user, schema=None):
        return llm_client.LLMResult(
            content={
                "perCriterion": [
                    {
                        "criterionId": c["id"],
                        "score": 9999,  # out of range: the guard must clamp it
                        "confidence": "high",
                        "reasoning": "Baik.",
                        "feedback": "Baik.",
                        "evidence": [{"passageId": "P1", "quote": "kalimat karangan yang tidak ada di jawaban"}],
                    }
                    for c in CRITERIA
                ],
                "suggestedFeedback": "Baik.",
            },
            provider="ollama",
            model="model-admin",
        )

    monkeypatch.setattr(llm_client, "chat_json", fake_chat_json)
    result = await evaluate_submission("Esai", "x", 100.0, CRITERIA, ANSWER)

    config = result["evaluatorConfig"]
    assert config["promptVersion"] == PROMPT_VERSION
    assert (config["provider"], config["model"], config["useCase"]) == ("ollama", "model-admin", "GRADING")
    for pc, criterion in zip(result["response"]["perCriterion"], CRITERIA, strict=True):
        assert 0 <= pc["score"] <= criterion["maxScore"]
        assert all(e["quote"] != "kalimat karangan yang tidak ada di jawaban" for e in pc["evidence"])
