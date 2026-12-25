// From Magic UI (https://magicui.design), MIT licence, see LICENSE in this folder.
// Changed: only the frame of the "Android" component, drawn around whatever is underneath.
import { useId } from "react";

const screen = { x: 16, y: 12, width: 360, height: 800 };

export function AndroidFrame({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg className={className} viewBox="0 0 392 824" fill="none" aria-hidden="true">
      <defs>
        <mask id={`${id}-cutout`}>
          <rect width="392" height="824" fill="white" />
          <rect {...screen} rx="40" fill="black" />
        </mask>
        <linearGradient id={`${id}-rim`} x2="0" y2="1">
          <stop stopColor="#b8bbc0" />
          <stop offset=".025" stopColor="#484b50" />
          <stop offset=".06" stopColor="#e0e1e4" />
          <stop offset=".16" stopColor="#777a80" />
          <stop offset=".55" stopColor="#45474c" />
          <stop offset=".91" stopColor="#8c9096" />
          <stop offset=".96" stopColor="#d3d5d9" />
          <stop offset=".99" stopColor="#46484c" />
          <stop offset="1" stopColor="#a4a6ab" />
        </linearGradient>
        <linearGradient id={`${id}-key`}>
          <stop stopColor="#28292c" />
          <stop offset=".75" stopColor="#91949a" />
          <stop offset="1" stopColor="#4e5056" />
        </linearGradient>
      </defs>
      <g mask={`url(#${id}-cutout)`}>
        <g fill={`url(#${id}-key)`} stroke="#36383d" strokeWidth=".6">
          <rect x="386" y="156" width="5" height="52" rx="2" />
          <rect x="386" y="248" width="5" height="98" rx="2" />
        </g>
        <rect x="4.5" y=".5" width="383" height="823" rx="51.5" fill={`url(#${id}-rim)`} stroke="#45464a" />
        <path d="M5 78h382M5 746h382" stroke="#252628" strokeWidth="3" strokeOpacity=".6" />
        <rect x="8" y="4" width="376" height="816" rx="48" fill="#09090b" stroke="#242528" strokeWidth="2" />
        <rect x="9" y="5" width="374" height="814" rx="47" stroke="white" strokeOpacity=".2" />
      </g>
      <g transform="translate(196 32)">
        <circle r="8.5" fill="#070709" stroke="#17171b" />
        <circle r="4.5" fill="#11151f" stroke="#252833" />
      </g>
    </svg>
  );
}
