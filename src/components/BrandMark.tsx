interface BrandMarkProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function BrandMark({ size = 'md' }: BrandMarkProps) {
  const frameClass =
    size === 'xs'
      ? 'h-7 w-7 p-[1.5px]'
      : size === 'sm'
        ? 'h-8 w-8 p-[1.5px]'
        : size === 'lg'
          ? 'h-14 w-14 p-[2px]'
          : 'h-10 w-10 p-[2px]';

  return (
    <div
      className={`${frameClass} inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-amber-500 via-amber-300 to-amber-600 shadow-sm shadow-slate-900/15 dark:shadow-black/50`}
    >
      <div className="h-full w-full rounded-full overflow-hidden ring-1 ring-white dark:ring-[#0B0F19] bg-[#1a0507]">
        <img
          src="/assets/aistudio/Gemini_Generated_Image_azyipjazyipjazyi_01edc84b.png"
          alt="TZ Plabon"
          className="h-full w-full object-cover object-top scale-105"
        />
      </div>
    </div>
  );
}
