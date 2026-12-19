import { classColor, classInitials, cn } from "@/shared/utils";

const SIZES = {
  sm: "size-6 rounded-[5px] text-[10px]",
  md: "size-9 rounded-lg text-sm",
  lg: "size-14 rounded-xl text-xl",
} as const;

/** Coloured monogram that identifies a class. Decorative: the class name is always next to it. */
export function ClassMark({
  classId,
  name,
  size = "md",
  className,
}: {
  classId: string;
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-display font-bold text-white",
        SIZES[size],
        className,
      )}
      style={{ background: classColor(classId) }}
    >
      {classInitials(name)}
    </span>
  );
}
