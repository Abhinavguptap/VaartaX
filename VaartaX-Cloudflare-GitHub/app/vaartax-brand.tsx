import Image from "next/image";

export default function VaartaXBrand({ priority = false }: { priority?: boolean }) {
  // A plain anchor intentionally performs a full navigation. On the
  // dashboard, clicking the logo therefore reloads and refreshes all data.
  return <a className="vx-brand vx-brand-logo" href="/" aria-label="Reload VaartaX home">
    <Image src="/vaartax-logo.png" alt="VaartaX — Conversations into Action" width={1098} height={683} priority={priority} unoptimized />
  </a>;
}
