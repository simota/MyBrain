export function ThoughtMark() {
  return (
    <svg className="thought-mark" viewBox="-24 -24 48 48" aria-hidden="true" fill="none">
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <path key={angle} d="M-6 -6 C-15 -19 4 -29 7 -14 Q9 -7 1 -2" stroke="currentColor"
          strokeWidth="3.4" strokeLinecap="round" transform={`rotate(${angle})`} />
      ))}
    </svg>
  );
}
