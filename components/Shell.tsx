import Link from "next/link";
import { logout } from "@/app/login/actions";

const LINKS = [
  { href: "/", label: "Dashboard", key: "dashboard" },
  { href: "/review", label: "Review", key: "review" },
  { href: "/leads", label: "Leads", key: "leads" },
  { href: "/keywords", label: "Keywords", key: "keywords" },
  { href: "/settings", label: "Settings", key: "settings" },
];

export default function Shell({
  active,
  children,
  counts,
}: {
  active: string;
  children: React.ReactNode;
  counts?: Partial<Record<string, number>>;
}) {
  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand">Lead Finder</div>
        {LINKS.map((l) => (
          <Link key={l.key} href={l.href} className={active === l.key ? "active" : ""}>
            <span>{l.label}</span>
            {counts?.[l.key] ? <span className="pill accent">{counts[l.key]}</span> : null}
          </Link>
        ))}
        <div className="spacer" />
        <form action={logout}>
          <button type="submit" className="small">Sign out</button>
        </form>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}

export function Flash({ ok, err, info }: { ok?: string; err?: string; info?: string }) {
  return (
    <>
      {ok && <div className="flash ok">{ok}</div>}
      {err && <div className="flash err">{err}</div>}
      {info && <div className="flash info">{info}</div>}
    </>
  );
}
