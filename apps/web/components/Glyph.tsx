// Geometric effect glyphs, 24px box, 2px strokes.
export function Glyph({ id, size = 24 }: { id: string; size?: number }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  let body: React.ReactNode;
  switch (id) {
    case 'shield':
      body = <path {...p} d="M5.1 15.5 A8 8 0 0 1 18.9 15.5" />;
      break;
    case 'repair':
      body = (
        <>
          <circle {...p} cx="12" cy="12" r="7" strokeOpacity=".35" />
          <path {...p} d="M12 5 A7 7 0 0 1 18.06 15.5" />
          <path {...p} d="M12 2.5v2M21.5 12h-2M12 21.5v-2" strokeWidth={1.5} />
        </>
      );
      break;
    case 'airstrike':
      body = (
        <>
          <path {...p} d="M4 6 L20 6" />
          <circle cx="7" cy="15" r="1.8" fill="currentColor" />
          <circle cx="12" cy="17" r="1.8" fill="currentColor" />
          <circle cx="17" cy="15" r="1.8" fill="currentColor" />
        </>
      );
      break;
    case 'overclock':
      body = <path {...p} d="M6 7l5 5-5 5M12 7l5 5-5 5" />;
      break;
    case 'swarm':
      body = (
        <>
          {[[12, 6], [7, 10], [17, 10], [9, 16], [15, 16]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="2" fill="currentColor" />
          ))}
        </>
      );
      break;
    case 'meteor':
      body = (
        <>
          <circle {...p} cx="14.5" cy="14.5" r="4.5" />
          <path {...p} d="M4 4l6 6" />
        </>
      );
      break;
    case 'brute':
      body = <path {...p} d="M12 3.5l7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z" />;
      break;
    case 'blackout':
      body = (
        <>
          <circle {...p} cx="12" cy="12" r="7.5" />
          <path d="M12 4.5 A7.5 7.5 0 0 1 12 19.5 Z" fill="currentColor" />
        </>
      );
      break;
    case 'koi':
      body = <path {...p} d="M4 12c3-5 10-5 13 0-3 5-10 5-13 0zM17 12l3.5-3v6z" />;
      break;
    case 'feed':
      body = (
        <>
          {[[8, 9], [13, 7], [16, 12], [10, 14], [14, 17]].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="1.3" fill="currentColor" />
          ))}
        </>
      );
      break;
    case 'lantern':
      body = (
        <>
          <rect {...p} x="8" y="7" width="8" height="10" rx="1" />
          <path {...p} d="M10 4.5h4M10 19.5h4" />
        </>
      );
      break;
    case 'heron':
      body = <path {...p} d="M6 19l4-7 2-7 3 3-3 4 6 7" />;
      break;
    default:
      body = <circle {...p} cx="12" cy="12" r="6" />;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {body}
    </svg>
  );
}
