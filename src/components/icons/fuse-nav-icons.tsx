import type { SVGProps } from "react";

/**
 * The FUSE nav icon set. Kade picked the rounded tray (the old lucide Inbox) over three
 * chamfered candidates on 2026-12-07, so that icon IS the spec and every other one is drawn
 * to it: 24x24, stroke 1.9, round caps and joins, 3.2 corner radius on anything rectangular,
 * one idea per icon.
 *
 * These replaced lucide in the Tools nav for two reasons. Branding is the smaller one. The
 * real one is that four pairs were byte-identical at 14px — Accounts/Creators,
 * Admin Templates/Batch Studio, Brand Drop/Madden Media, Cinema Studio/Campaign Director —
 * and the last pair sits side by side in the nav. Every icon here has its own silhouette.
 *
 * Adding one? Draw it to the rule above, and check it against the other fifteen AT 14px, not
 * at 24. Detail that reads at 24 fills in solid at 14; that is how the duplicates survived.
 */
function NavIcon({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

export type FuseNavIcon = typeof NavIcon;

export function FuseMessages(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></NavIcon>;
}

export function FuseAccounts(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="3" y="4.2" width="18" height="15.6" rx="3.2" /><circle cx="12" cy="10.4" r="2.5" /><path d="M7.9 16.9a4.4 4.4 0 0 1 8.2 0" /></NavIcon>;
}

export function FuseLeads(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M14.6 20v-1.6a4.4 4.4 0 0 0-4.4-4.4H7.1A4.4 4.4 0 0 0 2.7 18.4V20" /><circle cx="8.6" cy="7.5" r="3.4" /><path d="M18.4 7.4v5.6M21.2 10.2h-5.6" /></NavIcon>;
}

export function FuseTemplates(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="3" y="3" width="7.6" height="7.6" rx="2.2" /><rect x="13.4" y="3" width="7.6" height="7.6" rx="2.2" /><rect x="3" y="13.4" width="7.6" height="7.6" rx="2.2" /><rect x="13.4" y="13.4" width="7.6" height="7.6" rx="2.2" /></NavIcon>;
}

export function FuseImageStudio(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="3" y="4.2" width="18" height="15.6" rx="3.2" /><circle cx="8.9" cy="9.8" r="1.8" /><path d="M3.6 18.1 9 13.2a2.1 2.1 0 0 1 2.9 0l6 5.6" /></NavIcon>;
}

export function FuseRetro(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M8.3 7.6h7.4a5.8 5.8 0 0 1 5.8 5.8v.5a3.3 3.3 0 0 1-5.9 2l-.8-1.1H9.2l-.8 1.1a3.3 3.3 0 0 1-5.9-2v-.5a5.8 5.8 0 0 1 5.8-5.8z" /><path d="M6.3 12.1h2.8M7.7 10.7v2.8" /><circle cx="16" cy="11.6" r="1.05" /><circle cx="18.3" cy="13.4" r="1.05" /></NavIcon>;
}

export function FuseBatch(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="7.6" y="3" width="13.4" height="13.4" rx="3.2" /><path d="M16.4 21H6.2A3.2 3.2 0 0 1 3 17.8V7.6" /></NavIcon>;
}

export function FuseBrandDrop(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M12 2.9s6.2 6.3 6.2 10.4a6.2 6.2 0 0 1-12.4 0C5.8 9.2 12 2.9 12 2.9z" /><path d="M9.4 13.6a2.6 2.6 0 0 0 2.6 2.6" /></NavIcon>;
}

export function FuseCinema(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="2.6" y="4.4" width="18.8" height="12.8" rx="3.2" /><path d="M10.3 8.8 14.6 11l-4.3 2.2z" /><path d="M8.2 20.4h7.6" /></NavIcon>;
}

export function FuseMaddenMedia(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="3" y="4" width="18" height="16" rx="3.2" /><path d="M8.1 4.3v15.4M15.9 4.3v15.4" /><path d="M3.3 9.1h4.5M3.3 14.9h4.5M16.2 9.1h4.5M16.2 14.9h4.5" /></NavIcon>;
}

export function FuseCampaignDirector(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M3.4 10.1v3.8a2.1 2.1 0 0 0 2.1 2.1h2.2l8.6 4.3V3.7L7.7 8H5.5a2.1 2.1 0 0 0-2.1 2.1z" /><path d="M19.4 9.3a4.2 4.2 0 0 1 0 5.4" /></NavIcon>;
}

export function FuseOutfitSwap(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M8.7 3.3 4.2 5.5a1.6 1.6 0 0 0-.85 1.85l.8 3.1a.9.9 0 0 0 1.05.66l1.5-.3v8.5a1.7 1.7 0 0 0 1.7 1.7h7.2a1.7 1.7 0 0 0 1.7-1.7v-8.5l1.5.3a.9.9 0 0 0 1.05-.66l.8-3.1a1.6 1.6 0 0 0-.85-1.85L15.3 3.3a3.4 3.4 0 0 1-6.6 0z" /></NavIcon>;
}

export function FuseJewelrySwap(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M6.1 3.8h11.8a1.6 1.6 0 0 1 1.35.75l2.1 3.4a1.6 1.6 0 0 1-.15 1.9l-9.05 10a1.6 1.6 0 0 1-2.3 0l-9.05-10a1.6 1.6 0 0 1-.15-1.9l2.1-3.4a1.6 1.6 0 0 1 1.35-.75z" /><path d="M2.6 9.4h18.8" /></NavIcon>;
}

export function FuseOutputAudit(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><rect x="4.3" y="4.6" width="15.4" height="16.1" rx="3.2" /><path d="M9.3 4.8v-.9a1.7 1.7 0 0 1 1.7-1.7h2a1.7 1.7 0 0 1 1.7 1.7v.9" /><path d="m8.9 13.1 2.4 2.4 4.1-4.6" /></NavIcon>;
}

export function FuseCreators(props: SVGProps<SVGSVGElement>) {
  return <NavIcon {...props}><path d="M14.4 20.2v-1.6a4.4 4.4 0 0 0-4.4-4.4H6.9a4.4 4.4 0 0 0-4.4 4.4v1.6" /><circle cx="8.45" cy="7.7" r="3.4" /><path d="m18.3 3.4 1 2.3 2.3 1-2.3 1-1 2.3-1-2.3-2.3-1 2.3-1z" /></NavIcon>;
}
