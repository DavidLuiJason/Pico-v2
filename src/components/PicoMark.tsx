export function PicoMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="36" height="36" rx="10" fill="#0F6270" />
      <path
        d="M22.5 9.5C16.8 9.2 12 13.4 11.7 19.1C11.4 24.8 15.8 28.5 21.5 27.6C17.8 26.7 15.3 23.3 15.5 19.1C15.7 14.9 18.6 11 22.5 9.5Z"
        fill="#FFFFFF"
      />
      <circle cx="22.8" cy="18.2" r="2.7" fill="#FFFFFF" />
    </svg>
  );
}
