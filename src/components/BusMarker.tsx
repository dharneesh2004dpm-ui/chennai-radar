import { getFreshnessStyle } from '../lib/freshness';
import { getRouteColor } from '../lib/routeColors';
import type { FreshnessStatus } from '../types/transit';

export interface BusMarkerHandle {
  element: HTMLButtonElement;
  disc: HTMLDivElement;
  pulse: HTMLDivElement;
  arrow: SVGSVGElement;
  badge: HTMLSpanElement;
  routeId: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Create a lightweight, XSS-safe DOM element for a directional MapLibre bus marker.
 * Mutated directly inside requestAnimationFrame to keep 60 FPS mobile performance
 * without triggering React re-renders on every frame.
 */
export function createBusMarkerElement(
  vehicleId: string,
  routeId: string,
  onClick: () => void,
): BusMarkerHandle {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'bus-marker-root';
  element.setAttribute('aria-label', `Bus ${routeId} (${vehicleId})`);

  const shell = document.createElement('div');
  shell.className = 'bus-marker-shell';

  const disc = document.createElement('div');
  disc.className = 'bus-marker-disc';

  const pulse = document.createElement('div');
  pulse.className = 'bus-live-pulse';
  pulse.style.display = 'none';
  disc.appendChild(pulse);

  const arrow = document.createElementNS(SVG_NS, 'svg');
  arrow.setAttribute('viewBox', '0 0 24 24');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.classList.add('bus-marker-arrow');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M12 2L19 20L12 16L5 20L12 2Z');
  path.setAttribute('fill', '#f8fafc');
  path.setAttribute('stroke', '#020617');
  path.setAttribute('stroke-width', '1.2');
  arrow.appendChild(path);
  disc.appendChild(arrow);

  const badge = document.createElement('span');
  badge.className = 'bus-marker-badge';
  badge.textContent = routeId;
  badge.style.borderColor = getRouteColor(routeId);

  shell.appendChild(disc);
  shell.appendChild(badge);
  element.appendChild(shell);

  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });

  return { element, disc, pulse, arrow, badge, routeId };
}

/** Update marker freshness visuals (LIVE 100% / AGING 75% / STALE 45% dashed) and heading. */
export function updateBusMarkerVisuals(
  handle: BusMarkerHandle,
  freshness: FreshnessStatus,
  headingDeg: number,
  selected: boolean,
): void {
  const style = getFreshnessStyle(freshness);
  const shell = handle.element.firstElementChild as HTMLDivElement | null;
  if (shell) {
    shell.style.opacity = selected ? '1' : String(style.opacity);
  }
  handle.element.classList.toggle('bus-marker-selected', selected);
  handle.disc.style.border = `2.5px ${style.borderStyle} ${style.color}`;
  handle.disc.style.boxShadow = selected
    ? `0 0 0 3px rgba(34, 211, 238, 0.55), 0 4px 14px rgba(0, 0, 0, 0.65)`
    : `0 3px 10px rgba(0, 0, 0, 0.55)`;
  handle.pulse.style.display = freshness === 'LIVE' ? 'block' : 'none';
  handle.arrow.style.transform = `rotate(${Math.round(headingDeg)}deg)`;

  const arrowPath = handle.arrow.firstElementChild as SVGPathElement | null;
  if (arrowPath) {
    arrowPath.setAttribute('fill', freshness === 'STALE' ? '#cbd5e1' : style.color);
  }
}
