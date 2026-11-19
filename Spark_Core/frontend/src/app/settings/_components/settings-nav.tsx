import Link from "next/link";

const SECTIONS = [
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/account", label: "Account" },
] as const;

/** Tabs between the settings pages. */
export function SettingsNav({ current }: { current: (typeof SECTIONS)[number]["label"] }) {
  return (
    <nav aria-label="Settings sections" className="settingsNav">
      {SECTIONS.map((section) => (
        <Link aria-current={section.label === current ? "page" : undefined} href={section.href} key={section.href}>
          {section.label}
        </Link>
      ))}
    </nav>
  );
}
