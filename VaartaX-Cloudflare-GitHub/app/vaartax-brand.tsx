import Image from "next/image";
import Link from "next/link";

export default function VaartaXBrand({ priority = false }: { priority?: boolean }) {
  return <Link className="vx-brand vx-brand-logo" href="/" aria-label="VaartaX home">
    <Image src="/vaartax-logo.png" alt="VaartaX — Conversations into Action" width={1098} height={683} priority={priority} unoptimized />
  </Link>;
}
