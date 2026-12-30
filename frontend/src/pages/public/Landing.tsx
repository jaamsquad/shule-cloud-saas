import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { resolvePortal } from "@/lib/portal";
import api from "@/lib/api";
import SchoolLanding from "./SchoolLanding";
import { MarketingNav, MarketingFooter, NAVY, TEAL, PAGE_BG } from "./MarketingChrome";
import { DemoModal } from "./DemoModal";
import AppDownloadSection from "./AppDownload";
import PublicChatWidget from "./PublicChatWidget";
import {
  ArrowRight, Sparkles, Users, GraduationCap, WalletCards, BookOpenCheck,
  CalendarCheck, MessageSquareText, BarChart3, ShieldCheck, UserRound,
  CircleHelp, Clock3,
} from "lucide-react";

const portals = [
  { icon: Users, title: "Parents Portal", description: "Keep up with fees, attendance and learner progress." },
  { icon: GraduationCap, title: "Students Portal", description: "Find learning resources, results and school updates." },
  { icon: UserRound, title: "Staff Portal", description: "Manage classes, attendance and day-to-day tasks." },
  { icon: ShieldCheck, title: "Admin Portal", description: "See school operations in one connected workspace." },
];

const modules = [
  { icon: BookOpenCheck, title: "Academics & CBC", body: "Manage learning areas, assessments, grading and report cards." },
  { icon: WalletCards, title: "Fees & payments", body: "Organise fee structures, invoices, balances and M-PESA payments." },
  { icon: CalendarCheck, title: "Attendance", body: "Record attendance and keep guardians informed about absences." },
  { icon: MessageSquareText, title: "Communication", body: "Share school notices, messages and updates with the right people." },
  { icon: Clock3, title: "Timetables & staff", body: "Coordinate staff, lessons, rooms and the daily school schedule." },
  { icon: BarChart3, title: "Reports & insights", body: "Review academic and finance information from one place." },
];

const workflows = [
  {
    icon: Users,
    title: "Admissions and learner records",
    body: "Keep learner details, guardian contacts, class placement and school history organised as students move through your school.",
    points: ["Admissions and student profiles", "Classes, streams and guardian links", "Learner attendance and records"],
  },
  {
    icon: BookOpenCheck,
    title: "Teaching and assessment",
    body: "Plan day-to-day learning and record progress using the curriculum structures your school follows.",
    points: ["CBC learning areas and competencies", "Assessments, marks and report cards", "Timetables and learning resources"],
  },
  {
    icon: WalletCards,
    title: "Fees and school finance",
    body: "Bring fee schedules, student balances and incoming payments into a clearer finance workflow.",
    points: ["Fee structures and invoices", "M-PESA payment tracking", "Statements, receipts and finance reports"],
  },
  {
    icon: MessageSquareText,
    title: "Family and staff communication",
    body: "Share the right school information with parents, learners and staff through connected portals and messaging tools.",
    points: ["Parent and student portals", "School announcements and messages", "Attendance and results updates"],
  },
];

const rolloutSteps = [
  { number: "01", title: "Tell us about your school", body: "Choose your school type and the school management tools you are looking for." },
  { number: "02", title: "Add school details", body: "Enter the school name, contact information, county, education level, curriculum and preferred package." },
  { number: "03", title: "Add an administrator", body: "Provide the main contact details and create login credentials for the person responsible for the account." },
  { number: "04", title: "Verify and activate", body: "Confirm the administrator email. The registration is then reviewed and an activation code is provided before login." },
];

const questions = [
  { question: "Can ShuleCloud support the CBC curriculum?", answer: "ShuleCloud includes CBC learning and assessment workflows. Schools using 8-4-4 can also organise their academic work in the platform." },
  { question: "Can a school use CBC and 8-4-4 workflows?", answer: "The registration form lets you select CBC, 8-4-4, or both. Your school's curriculum setup can then be reviewed during onboarding." },
  { question: "Can parents access school information on their phones?", answer: "Parents can use the ShuleCloud portal on a phone or computer to check the information their school shares, including fees, attendance and results." },
  { question: "Can parents pay school fees with M-PESA?", answer: "ShuleCloud supports M-PESA payment workflows so schools can track payments and keep student fee accounts up to date." },
  { question: "Which school workflows can we manage?", answer: "The platform brings academics, fees, attendance, communication, staff workflows, timetables and reporting together. Available modules depend on your subscription package." },
  { question: "Can different staff members have different access?", answer: "Yes. Roles and permissions help schools give administrators, teachers, finance staff and other team members access to the tools relevant to their work." },
  { question: "Is our school's information separated from other schools?", answer: "Each school has its own database, and the platform checks school access against that school's tenant." },
  { question: "Can we see the platform before registering?", answer: "Yes. Use Book a Demo to ask our team for a walkthrough tailored to your school's workflows." },
  { question: "How do we get started?", answer: "Register your school or book a demo and our team will help you choose the right setup." },
];

export default function Landing() {
  const [demo, setDemo] = useState(false);
  const isTenantPortal = resolvePortal().portal === "tenant";
  const { data: publicSettings } = useQuery({
    queryKey: ["public-site-settings"],
    queryFn: async () => (await api.get("/onboard/public-settings")).data,
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: !isTenantPortal,
  });
  const clients = Array.isArray(publicSettings?.clients) ? publicSettings.clients : [];
  if (isTenantPortal) return <SchoolLanding />;

  return (
    <div className="sc-public-page sc-landing-page min-h-screen font-sans" style={{ background: PAGE_BG, color: NAVY }}>
      <DemoModal open={demo} onClose={() => setDemo(false)} />
      <MarketingNav />

      <section className="sc-home-hero">
        <div className="sc-home-hero__copy">
          <span className="sc-home-hero__eyebrow inline-flex items-center gap-2 font-black uppercase">
            <Sparkles className="w-4 h-4" /> School management made simpler
          </span>
          <h1 className="sc-home-hero__title">
            The Best School Management Software in <span>Kenya</span>
          </h1>
          <p className="sc-home-hero__description">
            Bring school administration, CBC and 8-4-4 academics, fees, attendance and communication together in one platform built for your school.
          </p>
          <div className="sc-home-hero__actions flex flex-wrap items-center">
            <button onClick={() => setDemo(true)} className="sc-home-hero__primary inline-flex items-center gap-2 text-white transition-transform hover:-translate-y-0.5">
              Book a Demo <ArrowRight className="w-4 h-4" />
            </button>
            <Link to="/register" className="sc-home-hero__secondary inline-flex items-center gap-2 border transition-colors hover:bg-white">
              Register Your School
            </Link>
          </div>
          <p className="sc-home-hero__trust flex items-center gap-3">
            <span className="sc-home-hero__avatars flex -space-x-2" aria-hidden="true">
              {["#f47721", "#8fc9e8", "#fff"].map((colour, index) => <span key={index} className="rounded-full border-2" style={{ background: colour }} />)}
            </span>
            Made for Kenyan schools · CBC and 8-4-4 · Works on phones
          </p>
        </div>

        <div className="sc-home-hero__visual">
          <div className="sc-home-hero__frame sc-home-hero__frame--portrait">
            <img src="/icons/muzamil.png" alt="Student holding a book" className="sc-home-hero__portrait" loading="eager" />
            <div className="sc-home-hero__image-caption"><span>School leaders of tomorrow</span><b>Learning drives progress.</b></div>
          </div>
        </div>
      </section>

      <section className="sc-home-why">
        <div className="sc-home-why__visual">
          <div className="sc-home-why__visual-card">
            <img src="/auth-hero.png" alt="A graduate using a laptop" loading="lazy" />
          </div>
        </div>
        <div className="sc-home-why__copy">
          <h2>Why ShuleCloud?</h2>
          <h3>School operations, connected.</h3>
          <p>Spend less time switching between records and more time supporting learners. ShuleCloud brings daily administration, teaching and family communication into a clear, shared workspace.</p>
          <Link to="/features" className="sc-home-why__link">Explore the platform <ArrowRight size={19} /></Link>
        </div>
      </section>

      <section className="sc-home-section sc-home-portals">
        <div className="sc-home-section__heading">
          <h2>One school. Connected portals.</h2>
          <p>Give each member of your school community a clear place to find what they need.</p>
        </div>
        <div className="sc-home-portals__grid">
          {portals.map(({ icon: Icon, title, description }) => (
            <article className="sc-home-portal-card" key={title}>
              <Icon aria-hidden="true" />
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="sc-home-section sc-home-modules">
        <div className="sc-home-section__heading">
          <h2>System Modules</h2>
          <p>Everyday school workflows, available together in one platform.</p>
        </div>
        <div className="sc-home-modules__grid">
          {modules.map(({ icon: Icon, title, body }) => (
            <article className="sc-home-module-card" key={title}>
              <Icon aria-hidden="true" />
              <h3>{title}</h3>
              <p>{body}</p>
            </article>
          ))}
        </div>
      </section>

      {clients.length > 0 && <section className="sc-home-section sc-home-clients">
        <div className="sc-home-section__heading">
          <h2>Our Clients</h2>
          <p>Schools and learning institutions using the platform.</p>
        </div>
        <div className="sc-home-clients__grid">
          {clients.map(({ id, name, logo }: { id: string; name: string; logo: string }) => (
            <article className="sc-home-client-card" key={id || `${name}-${logo}`}>
              <div className="sc-home-client-card__logo"><img src={logo} alt={`${name} logo`} loading="lazy" /></div>
              <h3>{name}</h3>
            </article>
          ))}
        </div>
      </section>}

      <section className="sc-home-section sc-home-workflows">
        <div className="sc-home-section__heading">
          <h2>How the work fits together</h2>
          <p>Understand how daily school information moves from the office to classrooms and families.</p>
        </div>
        <div className="sc-home-workflows__grid">
          {workflows.map(({ icon: Icon, title, body, points }) => (
            <article className="sc-home-workflow-card" key={title}>
              <div className="sc-home-workflow-card__icon"><Icon aria-hidden="true" /></div>
              <h3>{title}</h3>
              <p>{body}</p>
              <ul>{points.map((point) => <li key={point}>{point}</li>)}</ul>
            </article>
          ))}
        </div>
        <div className="sc-home-workflows__note">
          <ShieldCheck aria-hidden="true" />
          <p><b>Access stays organised.</b> Staff permissions help schools limit tools and information to the roles that need them, while each school's workspace remains separate.</p>
        </div>
      </section>

      <section className="sc-home-section sc-home-onboarding">
        <div className="sc-home-section__heading">
          <h2>What happens when you register?</h2>
          <p>A clear path from your first school details to an activated administrator account.</p>
        </div>
        <ol className="sc-home-onboarding__steps">
          {rolloutSteps.map(({ number, title, body }) => (
            <li className="sc-home-onboarding__step" key={number}>
              <span>{number}</span>
              <div><h3>{title}</h3><p>{body}</p></div>
            </li>
          ))}
        </ol>
        <div className="sc-home-onboarding__links">
          <Link to="/register">Register your school <ArrowRight size={17} /></Link>
          <button onClick={() => setDemo(true)}>Ask for a walkthrough <ArrowRight size={17} /></button>
        </div>
      </section>

      <section className="sc-home-section sc-home-faq">
        <div className="sc-home-section__heading">
          <h2>Frequently Asked Questions</h2>
          <p>Quick answers about bringing your school onto ShuleCloud.</p>
        </div>
        <Link className="sc-home-faq__more" to="/faq"><CircleHelp size={20} />&nbsp; More FAQs</Link>
        <div className="sc-home-faq__list">
          {questions.map(({ question, answer }, index) => (
            <details className="sc-home-faq__item" key={question} open={index === 0}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <AppDownloadSection />

      <section className="sc-home-section sc-home-modules">
        <div className="sc-home-section__heading">
          <h2>Ready to simplify school management?</h2>
          <p>Talk with our team about the right setup for your school.</p>
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          <button onClick={() => setDemo(true)} className="inline-flex min-h-12 items-center gap-2 rounded-full px-7 font-bold text-white" style={{ background: TEAL }}>Book a Demo <ArrowRight size={17} /></button>
          <Link to="/register" className="inline-flex min-h-12 items-center rounded-full border border-white/50 px-7 font-bold text-white">Register Your School</Link>
        </div>
      </section>

      <MarketingFooter />
      <PublicChatWidget />
    </div>
  );
}
