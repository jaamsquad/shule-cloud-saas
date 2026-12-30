import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import "./marketing-visual.css";
import {
  Menu, Mail, Phone, MapPin, Shield, Lock, X, Globe, Share2, GraduationCap, BookOpen, Pencil,
} from "lucide-react";

// ShuleCloud public marketing palette: indigo, orange and pale blue.
export const NAVY = "#292c82";
export const NAVY_DEEP = "#20236d";
export const TEAL = "#f47721";
export const TEAL_DARK = "#dc6415";
export const MINT = "#ffc08a";
export const MINT_SOFT = "#ffead9";
export const PAGE_BG = "#dfe9ef";
// Back-compat aliases (older imports referenced PURPLE) → mapped to the new palette.
export const PURPLE = TEAL;
export const PURPLE_LIGHT = MINT_SOFT;
export const BLUE = NAVY;
export const CONTACT_PHONE = "+254 726 151 104";
export const CONTACT_PHONE_RAW = "+254726151104";
export const CONTACT_EMAIL = "hello@shulecloud.com";

// Reusable UI atoms in the new design language.
export function IconChip({ icon: Icon, className = "" }: { icon: any; className?: string }) {
  return (
    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${className}`} style={{ background: MINT_SOFT }}>
      <Icon className="w-5 h-5" style={{ color: TEAL }} />
    </div>
  );
}
export function TealButton({ to, children, className = "" }: { to: string; children: ReactNode; className?: string }) {
  return <Link to={to} className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-white rounded-lg transition-colors ${className}`} style={{ background: TEAL }}>{children}</Link>;
}
export function OutlineButton({ to, children, className = "" }: { to: string; children: ReactNode; className?: string }) {
  return <Link to={to} className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold rounded-lg border transition-colors ${className}`} style={{ color: NAVY, borderColor: "#d4dee6", background: "#fff" }}>{children}</Link>;
}

// Top-level links mirror the reference's compact product/company navigation.
const NAV_LINKS: { label: string; to: string }[] = [
  { label: "About", to: "/about" },
  { label: "Features", to: "/features" },
  { label: "Blog", to: "/blogs" },
  { label: "Pricing", to: "/register" },
  { label: "FAQs", to: "/faq" },
  { label: "Contact", to: "/contact" },
];

/** Scroll reveals and small, scroll-reactive learning doodles for public pages. */
export function PublicPageMotion() {
  const decorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = decorRef.current?.closest<HTMLElement>(".sc-public-page, .sc-registration-page");
    if (!host) return;

    const selector = [
      ":scope > section:not(.sc-home-hero)",
      ".sc-home-hero__copy, .sc-home-hero__visual",
      ".sc-home-portal-card, .sc-home-module-card, .sc-home-client-card, .sc-home-workflow-card, .sc-home-onboarding__step, .sc-home-faq__item",
      ".sc-faq-accordion, .sc-register-step-panel",
    ].join(",");
    const observed = new WeakSet<HTMLElement>();
    let revealIndex = 0;

    let observer: IntersectionObserver | undefined;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in-view");
          observer?.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -32px 0px" });
    }

    const revealTargets = () => {
      host.querySelectorAll<HTMLElement>(selector).forEach((target) => {
        if (observed.has(target)) return;
        observed.add(target);
        target.classList.add("sc-scroll-reveal");
        target.style.setProperty("--sc-reveal-delay", `${(revealIndex++ % 4) * 65}ms`);
        if (observer) observer.observe(target);
        else target.classList.add("is-in-view");
      });
    };
    revealTargets();

    const mutationObserver = "MutationObserver" in window ? new MutationObserver(revealTargets) : undefined;
    mutationObserver?.observe(host, { childList: true, subtree: true });

    let frame = 0;
    const updateDoodles = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const scroll = window.scrollY;
        decorRef.current?.querySelectorAll<HTMLElement>(".sc-education-floater").forEach((node, index) => {
          const drift = Math.sin(scroll / 170 + index) * 10 + scroll * (index % 2 ? 0.035 : -0.022);
          const angle = Math.sin(scroll / 280 + index) * 8;
          node.style.transform = `translate3d(0, ${drift}px, 0) rotate(${angle}deg)`;
        });
      });
    };
    window.addEventListener("scroll", updateDoodles, { passive: true });
    updateDoodles();

    return () => {
      observer?.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener("scroll", updateDoodles);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={decorRef} className="sc-education-floaters" aria-hidden="true">
      <BookOpen className="sc-education-floater sc-education-floater--book" />
      <Pencil className="sc-education-floater sc-education-floater--pencil" />
      <GraduationCap className="sc-education-floater sc-education-floater--cap" />
    </div>
  );
}

export function MarketingNav() {
  const [openMobile, setOpenMobile] = useState(false);
  const { pathname } = useLocation();
  const isActive = (to: string) => pathname === to || (to !== "/" && pathname.startsWith(to));

  return (
    <header className="sc-marketing-nav sticky top-0 z-50 border-b" style={{ background: PAGE_BG, borderColor: "rgba(41,44,130,.12)" }}>
      <PublicPageMotion />
      <div className="sc-marketing-nav__inner">
        <Link to="/" className="sc-marketing-nav__brand" aria-label="ShuleCloud home">
          <span className="sc-marketing-nav__mark"><GraduationCap aria-hidden="true" /></span>
          <span>Shule<span>Cloud</span></span>
        </Link>

        {/* Centered links */}
        <nav className="sc-marketing-nav__links items-center text-sm font-semibold">
          {NAV_LINKS.map(l => (
            <Link key={l.to} to={l.to} className="sc-marketing-nav__link relative py-1.5 transition-colors" style={{ color: isActive(l.to) ? TEAL : "#334155" }}>
              {l.label}
              {isActive(l.to) && <span className="absolute left-0 -bottom-0.5 w-full h-0.5 rounded" style={{ background: TEAL }} />}
            </Link>
          ))}
        </nav>

        {/* Right actions */}
        <div className="sc-marketing-nav__actions items-center">
          <Link to="/login" className="sc-marketing-nav__login font-bold" style={{ color: NAVY }}>Login</Link>
          <Link to="/register" className="sc-marketing-nav__register font-bold" style={{ color: NAVY }}>Register</Link>
          <a href={`tel:${CONTACT_PHONE_RAW}`} className="sc-marketing-nav__phone" aria-label={`Call sales at ${CONTACT_PHONE}`}>
            <Phone aria-hidden="true" /> <span><small>Sales</small>{CONTACT_PHONE}</span>
          </a>
          <button onClick={() => setOpenMobile(true)} aria-label="Open menu" className="sc-marketing-nav__menu p-2" style={{ color: NAVY }}><Menu className="w-6 h-6" /></button>
        </div>
      </div>

      {/* Mobile drawer */}
      {openMobile && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpenMobile(false)} />
          <div className="absolute left-0 top-0 h-full w-80 bg-white p-6 overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <span className="text-xl font-black" style={{ color: NAVY }}>Shule<span style={{ color: TEAL }}>Cloud</span></span>
              <button onClick={() => setOpenMobile(false)}><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            {NAV_LINKS.map(l => <Link key={l.to} to={l.to} onClick={() => setOpenMobile(false)} className="block py-2.5 text-sm font-bold" style={{ color: isActive(l.to) ? TEAL : NAVY }}>{l.label}</Link>)}
            <Link to="/login" onClick={() => setOpenMobile(false)} className="mt-4 flex items-center justify-center h-11 rounded-lg text-sm font-bold border" style={{ color: NAVY, borderColor: "#d4dee6" }}><Lock className="w-3.5 h-3.5 mr-1.5" /> Login</Link>
            <Link to="/register" onClick={() => setOpenMobile(false)} className="mt-2 flex items-center justify-center h-11 rounded-lg text-sm font-bold text-white" style={{ background: TEAL }}>Get Started</Link>
          </div>
        </div>
      )}
    </header>
  );
}

/**
 * School photo behind a purple gradient — the standard backdrop for the purple
 * hero bands across the public site. Absolutely positioned; place inside a
 * `relative overflow-hidden` section and render content in a sibling with
 * `relative` so it sits above this layer.
 */
export function HeroBackdrop() {
  return (
    <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${NAVY} 0%, ${NAVY_DEEP} 100%)` }}>
      {/* subtle geometric texture */}
      <div className="absolute inset-0 opacity-[0.06]" style={{ backgroundImage: "radial-gradient(circle at 20% 30%, #fff 1px, transparent 1px), radial-gradient(circle at 80% 70%, #fff 1px, transparent 1px)", backgroundSize: "48px 48px" }} />
    </div>
  );
}

/**
 * Shared shell for public info/legal pages (Terms, Privacy, Status, …) so they
 * match the landing page — purple header band + the marketing nav and footer.
 */
export function LegalShell({ title, subtitle, badge, lastUpdated, children }: { title: string; subtitle?: string; badge?: string; lastUpdated?: string; children: ReactNode }) {
  return (
    <div className="sc-public-page min-h-screen text-slate-800 font-sans" style={{ background: PAGE_BG }}>
      <MarketingNav />
      <section className="sc-public-intro relative overflow-hidden text-center py-16 px-6">
        <div className="relative max-w-3xl mx-auto">
          {badge && <span className="inline-block text-[11px] font-black uppercase tracking-wide px-3 py-1 rounded-full mb-4" style={{ background: MINT_SOFT, color: TEAL }}>{badge}</span>}
          <h1 className="text-4xl md:text-5xl font-black" style={{ color: NAVY }}>{title}</h1>
          {subtitle && <p className="text-slate-600 text-lg mt-3">{subtitle}</p>}
          {lastUpdated && <p className="text-slate-500 text-sm mt-3">Last Updated: {lastUpdated}</p>}
        </div>
      </section>
      <main className="max-w-4xl mx-auto px-6 py-14">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-8 md:p-10 prose-legal">{children}</div>
      </main>
      <MarketingFooter />
    </div>
  );
}

const FOOTER_COLS: { h: string; links: [string, string][] }[] = [
  { h: "Product", links: [["Features", "/features"], ["Pricing", "/register"], ["Blog", "/blogs"], ["Status", "/status"]] },
  { h: "Company", links: [["About Us", "/about"], ["Contact", "/contact"], ["FAQs", "/faq"], ["Sign In", "/login"]] },
  { h: "Resources", links: [["Help Center", "/faq"], ["Get Started", "/register"], ["Documentation", "/features"]] },
  { h: "Legal", links: [["Terms of Service", "/terms"], ["Privacy Policy", "/privacy"]] },
];

export function MarketingFooter() {
  return (
    <footer className="sc-marketing-footer text-white pt-16 pb-8" style={{ background: NAVY }}>
      <div className="max-w-7xl mx-auto px-6 grid grid-cols-2 md:grid-cols-6 gap-8">
        <div className="col-span-2">
          <div className="text-2xl font-black mb-4" style={{ fontFamily: "'Poppins', sans-serif" }}>Shule<span style={{ color: MINT }}>Cloud</span></div>
          <p className="text-sm text-white/60 max-w-xs mb-5">The all-in-one cloud platform powering schools across Kenya — academics, finance, communication and more.</p>
          <div className="space-y-1.5 text-sm text-white/60">
            <p className="flex items-center gap-2"><Mail className="w-4 h-4 text-white/40" /> {CONTACT_EMAIL}</p>
            <p className="flex items-center gap-2"><Phone className="w-4 h-4 text-white/40" /> {CONTACT_PHONE}</p>
            <p className="flex items-center gap-2"><MapPin className="w-4 h-4 text-white/40" /> Nairobi, Kenya</p>
          </div>
        </div>
        {FOOTER_COLS.map(col => (
          <div key={col.h}>
            <p className="font-black text-sm mb-3 text-white">{col.h}</p>
            <div className="space-y-2">
              {col.links.map(([label, to]) => <Link key={label} to={to} className="block text-sm text-white/60 hover:text-white transition-colors">{label}</Link>)}
            </div>
          </div>
        ))}
      </div>
      <div className="max-w-7xl mx-auto px-6 mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-white/50">
        <span>© {new Date().getFullYear()} ShuleCloud. All rights reserved.</span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5"><Globe className="w-3.5 h-3.5" /> Global</span>
          <span className="inline-flex items-center gap-1.5"><Share2 className="w-3.5 h-3.5" /> Share</span>
          {/* Platform owner / super-admin entry — manages all schools on the system. */}
          <Link to="/owner/login" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-white transition-colors" style={{ background: TEAL }}>
            <Shield className="w-3.5 h-3.5" /> Admin
          </Link>
        </div>
      </div>
    </footer>
  );
}
