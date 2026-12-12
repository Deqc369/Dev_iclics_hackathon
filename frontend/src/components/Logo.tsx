// The product's mark, drawn here on purpose.
//
// It is original, not the Cardano logo: a hexagon (the shape the ecosystem uses
// for its identity) drawn around a coin, and three dots on an arc that stand for
// the members waiting their turn. Cardano's colour is the accent when the theme
// passes it in; everything else uses currentColor so both palettes work.
//
// No image file, no icon font, no dependency: an inline SVG that inherits the
// theme and stays crisp at any size.
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="Natillera"
      className="logo"
    >
      {/* Hexágono: la forma con la que el ecosistema dibuja su identidad. */}
      <path
        d="M24 3.5 41.7 13.75v20.5L24 44.5 6.3 34.25v-20.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
        opacity="0.55"
      />
      {/* Moneda: el pozo. */}
      <circle cx="24" cy="24" r="8.6" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <path d="M24 18.6v10.8M21 21.4h4.6a2.4 2.4 0 0 1 0 4.8H21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      {/* Tres turnos sobre un arco: los socios esperando su ronda. */}
      <circle cx="24" cy="9.4" r="1.9" fill="currentColor" />
      <circle cx="36.6" cy="31.2" r="1.9" fill="currentColor" />
      <circle cx="11.4" cy="31.2" r="1.9" fill="currentColor" />
    </svg>
  );
}
