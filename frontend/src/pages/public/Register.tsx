import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useRef } from "react";
import { GraduationCap, Eye, EyeOff, User, Lock, Mail, ArrowRight, Globe, Building2, Building, Phone, Clock, ShieldCheck, KeyRound, RefreshCw, MapPin, WalletCards, BookOpen, BookOpenCheck, Check, ChevronDown, School, LayoutDashboard, UsersRound, Baby, Layers, Library, House, Landmark, Church, Handshake, Package, Sparkles, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

type Step = "form" | "otp" | "waiting";
type PlanOption = { id: string; name: string; price: number; billingCycle: string; description?: string };
const RECOMMEND_PACKAGE = "__recommend_package__";

const counties = ["Mombasa", "Kwale", "Kilifi", "Tana River", "Lamu", "Taita-Taveta", "Garissa", "Wajir", "Mandera", "Marsabit", "Isiolo", "Meru", "Tharaka-Nithi", "Embu", "Kitui", "Machakos", "Makueni", "Nyandarua", "Nyeri", "Kirinyaga", "Murang'a", "Kiambu", "Turkana", "West Pokot", "Samburu", "Trans Nzoia", "Uasin Gishu", "Elgeyo-Marakwet", "Nandi", "Baringo", "Laikipia", "Nakuru", "Narok", "Kajiado", "Kericho", "Bomet", "Kakamega", "Vihiga", "Bungoma", "Busia", "Siaya", "Kisumu", "Homa Bay", "Migori", "Kisii", "Nyamira", "Nairobi"];

type RegistrationOption = { value: string; label: string; description?: string; group?: string; disabled?: boolean; icon?: LucideIcon };

function RegistrationDropdown({
  icon: Icon,
  value,
  placeholder,
  searchPlaceholder,
  options,
  onChange,
  emptyMessage = "No matching options",
}: {
  icon: LucideIcon;
  value: string;
  placeholder: string;
  searchPlaceholder: string;
  options: RegistrationOption[];
  onChange: (value: string) => void;
  emptyMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);
  const groups = [...new Set(options.map((option) => option.group || "Options"))];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={placeholder}
          aria-expanded={open}
          className={`group flex min-h-11 w-full items-center gap-2.5 rounded-xl border bg-white/75 px-3 text-left shadow-sm transition-all hover:border-[#B4C2F2] hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C67F2]/25 ${open ? "border-[#6977E8] ring-2 ring-[#5C67F2]/15" : "border-[#DCE5F4]"}`}
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gray-100 text-gray-600"><Icon className="h-4 w-4" /></span>
          <span className={`min-w-0 flex-1 truncate text-[11px] font-semibold ${selected ? "text-gray-700" : "text-gray-400"}`}>{selected?.label || placeholder}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? "rotate-180 text-gray-700" : ""}`} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" sideOffset={8} className="z-[120] w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[20px] border border-[#DFE6F5] bg-white p-2 shadow-[0_18px_55px_rgba(41,54,125,.16)]">
        <Command className="rounded-[15px] bg-white text-gray-800" shouldFilter>
          <CommandInput placeholder={searchPlaceholder} className="h-10 text-xs placeholder:text-gray-400" />
          <CommandList className="max-h-[275px] px-1 pb-1 pt-1">
            <CommandEmpty className="py-8 text-center text-xs text-gray-400">{emptyMessage}</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group} heading={group} className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[9px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[.12em] [&_[cmdk-group-heading]]:text-gray-400">
                {options.filter((option) => (option.group || "Options") === group).map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.label}
                    disabled={option.disabled}
                    onSelect={() => {
                      if (option.disabled) return;
                      onChange(option.value);
                      setOpen(false);
                    }}
                    className="group my-0.5 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-gray-700 data-[selected=true]:bg-[#EEF4FF] data-[selected=true]:text-[#3B4BC4] data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-55"
                  >
                    {option.icon && <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gray-100 text-gray-600 group-data-[selected=true]:bg-white"><option.icon className="h-4 w-4" /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] font-semibold">{option.label}</span>
                      {option.description && <span className="mt-0.5 block truncate text-[9px] font-normal text-gray-400">{option.description}</span>}
                    </span>
                    {value === option.value && <Check className="h-4 w-4 shrink-0 text-gray-700" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export default function Register() {
  const navigate = useNavigate();

  // If the platform owner has disabled public registration, redirect to landing.
  useEffect(() => {
    let active = true;
    api.get("/onboard/public-settings")
      .then((r) => { if (active && r.data?.registrationEnabled === false) { toast.info("Registration is currently closed. Please contact us."); navigate("/", { replace: true }); } })
      .catch(() => {});
    return () => { active = false; };
  }, [navigate]);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [step, setStep] = useState<Step>("form");
  const [formStep, setFormStep] = useState<1 | 2 | 3 | 4>(1);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [otp, setOtp] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansLoadError, setPlansLoadError] = useState(false);
  const [plansReload, setPlansReload] = useState(0);

  const [formData, setFormData] = useState({
    joinAs: "School",
    lookingFor: "Complete School Management System",
    schoolName: "",
    subdomain: "",
    schoolEmail: "",
    schoolPhone: "",
    educationLevel: "",
    curriculum: "",
    ownership: "",
    county: "",
    taxPin: "",
    planId: "",
    adminName: "",
    adminEmail: "",
    adminPhone: "",
    referralCode: "",
    password: "",
    confirmPassword: "",
  });

  useEffect(() => {
    let active = true;
    setPlansLoading(true);
    setPlansLoadError(false);
    api.get("/onboard/registration-options")
      .then((r) => {
        if (!active) return;
        const received = Array.isArray(r.data?.plans) ? r.data.plans : Array.isArray(r.data) ? r.data : [];
        const available: PlanOption[] = received
          .filter((plan: any) => plan?.isActive !== false)
          .map((plan: any) => ({
            id: String(plan?.id ?? plan?._id ?? ""),
            name: String(plan?.name || "School plan"),
            price: Number(plan?.price ?? plan?.priceMonthly ?? 0) || 0,
            billingCycle: String(plan?.billingCycle || "monthly"),
            description: String(plan?.description || ""),
          }))
          .filter((plan: PlanOption) => Boolean(plan.id));
        setPlans(available);
      })
      .catch(() => { if (active) setPlansLoadError(true); })
      .finally(() => { if (active) setPlansLoading(false); });
    return () => { active = false; };
  }, [plansReload]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { id, value } = e.target;
    if (id === 'subdomain') {
        setFormData(prev => ({ ...prev, [id]: value.toLowerCase().replace(/[^a-z0-9-]/g, '') }));
    } else if (id === 'taxPin') {
        setFormData(prev => ({ ...prev, [id]: value.toUpperCase() }));
    } else {
        setFormData(prev => ({ ...prev, [id]: value }));
    }
  };

  const handleSelectChange = (id: string, value: string) => {
    setFormData((prev) => ({ ...prev, [id]: value }));
  };

  const nextFormStep = () => {
    if (formRef.current && !formRef.current.reportValidity()) return;
    if (formStep === 2) {
      const requiredSchoolFields: (keyof typeof formData)[] = ["schoolName", "subdomain", "schoolEmail", "schoolPhone", "educationLevel", "curriculum", "ownership", "county"];
      if (requiredSchoolFields.some((field) => !String(formData[field] || "").trim())) {
        toast.error("Please complete the required school details");
        return;
      }
    }
    if (formStep === 3 && formData.password !== formData.confirmPassword) { toast.error("Passwords do not match"); return; }
    if (formStep < 4) setFormStep((formStep + 1) as 1 | 2 | 3 | 4);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formStep < 4) { nextFormStep(); return; }
    if (formData.password !== formData.confirmPassword) { toast.error("Passwords do not match"); return; }
    if (!formData.subdomain) { toast.error("Subdomain is required"); return; }
    setIsLoading(true);
    try {
      await api.post("/onboard/register-tenant", formData);
      toast.success("Verification code sent to your email.");
      setStep("otp");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Registration failed.");
    } finally {
      setIsLoading(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      await api.post("/onboard/verify-email", { subdomain: formData.subdomain, otp });
      toast.success("Email verified!");
      setStep("waiting");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Verification failed.");
    } finally { setIsLoading(false); }
  };

  const resendOtp = async () => {
    try { await api.post("/onboard/resend-otp", { subdomain: formData.subdomain }); toast.success("New code sent."); }
    catch (err: any) { toast.error(err?.response?.data?.message || "Could not resend."); }
  };

  const activate = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      await api.post("/onboard/activate", { subdomain: formData.subdomain, code: activationCode });
      toast.success("Account activated! You can now log in.");
      navigate("/login");
    } catch (err: any) {
      toast.error(err?.response?.data?.message || "Invalid activation code.");
    } finally { setIsLoading(false); }
  };

  return (
    <div className="min-h-screen flex bg-white font-sans">
      {/* Left Column - Form */}
      <div className="flex-1 min-h-screen flex flex-col justify-center items-center px-8 py-8 lg:px-12 bg-[#EFF6FF]">
        <div className="w-full max-w-[360px] space-y-5">
          {/* Logo & Header */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 bg-gray-800 rounded-lg flex items-center justify-center text-white">
                <GraduationCap className="w-6 h-6" />
              </div>
                <h1 className="text-xl font-black tracking-tight text-gray-800">
                shule<span className="text-[#5C67F2]">cloud</span>
              </h1>
            </div>
            <p className="text-[10px] text-gray-500 font-medium leading-relaxed">
              Start managing your school like a pro!
            </p>
            <h2 className="text-base font-bold text-[#5C67F2]">Create Account.</h2>
            {step === "form" && (
              <div className="pt-2 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-bold text-gray-500"><span className="text-[#5C67F2]">{formStep * 25}% complete</span><span>{["About", "School", "Your details", "Review"][formStep - 1]}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-[#DCE5F4]" role="progressbar" aria-label="Registration progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={formStep * 25}>
                  <div className="h-full rounded-full bg-[#5C67F2] transition-[width] duration-300" style={{ width: `${formStep * 25}%` }} />
                </div>
              </div>
            )}
          </div>

          {/* Step 1 — Registration form */}
          {step === "form" && (
          <form ref={formRef} onSubmit={handleRegister} className="space-y-4">
            <div className="space-y-3">
              {formStep === 1 && (
              <div className="space-y-3">
              <p className="text-[11px] font-bold text-gray-500">Tell us what your school is looking for.</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                  <RegistrationDropdown
                    icon={Building2}
                    value={formData.joinAs}
                    placeholder="Join as"
                    searchPlaceholder="Search school types..."
                    onChange={(value) => handleSelectChange("joinAs", value)}
                    options={[
                      { value: "School", label: "Single school", description: "One school campus", group: "School type", icon: School },
                      { value: "Multi-campus school group", label: "School group", description: "Manage more than one campus", group: "School type", icon: Building },
                    ]}
                  />
                </div>
                <div className="relative group">
                  <RegistrationDropdown
                    icon={BookOpen}
                    value={formData.lookingFor}
                    placeholder="Looking for"
                    searchPlaceholder="Search school tools..."
                    onChange={(value) => handleSelectChange("lookingFor", value)}
                    options={[
                      { value: "Complete School Management System", label: "Complete school system", description: "Academics, finance and operations", group: "Platform setup", icon: LayoutDashboard },
                      { value: "Academics and CBC", label: "Academics and CBC", description: "Learning, assessment and reports", group: "Platform setup", icon: BookOpenCheck },
                      { value: "Fees and finance", label: "Fees and finance", description: "Fee tracking and payment workflows", group: "Platform setup", icon: WalletCards },
                      { value: "Parent and student portals", label: "Parent and student portals", description: "Connect families with school updates", group: "Platform setup", icon: UsersRound },
                    ]}
                  />
                </div>
              </div>
              </div>
              )}

              {formStep === 2 && (
              <div className="space-y-3">
              <p className="text-[11px] font-bold text-gray-500">School details</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                    <Building2 className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                    <input
                    id="schoolName"
                    placeholder="School Name"
                    value={formData.schoolName}
                    onChange={handleChange}
                    className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                    required
                    />
                </div>
                <div className="relative group">
                    <Globe className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                    <input
                    id="subdomain"
                    placeholder="Subdomain"
                    value={formData.subdomain}
                    onChange={handleChange}
                    className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                    required
                    />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                  <Mail className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                  <input id="schoolEmail" type="email" placeholder="School Email" value={formData.schoolEmail} onChange={handleChange} className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] transition-all text-[10px] text-gray-700 font-medium" required />
                </div>
                <div className="relative group">
                  <Phone className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                  <input id="schoolPhone" type="tel" placeholder="School Mobile No." value={formData.schoolPhone} onChange={handleChange} className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] transition-all text-[10px] text-gray-700 font-medium" required />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                  <RegistrationDropdown
                    icon={GraduationCap}
                    value={formData.educationLevel}
                    placeholder="Education level"
                    searchPlaceholder="Search education levels..."
                    onChange={(value) => handleSelectChange("educationLevel", value)}
                    options={[
                      { value: "Early Childhood", label: "Early Childhood", description: "Early years education", group: "Education levels", icon: Baby },
                      { value: "Primary", label: "Primary", description: "Primary school", group: "Education levels", icon: School },
                      { value: "Junior School", label: "Junior School", description: "Junior secondary learning", group: "Education levels", icon: BookOpen },
                      { value: "Secondary", label: "Secondary", description: "Secondary school", group: "Education levels", icon: GraduationCap },
                      { value: "College / TVET", label: "College / TVET", description: "Technical and vocational education", group: "Education levels", icon: Library },
                      { value: "Multiple levels", label: "Multiple levels", description: "School offers more than one level", group: "Education levels", icon: Layers },
                    ]}
                  />
                </div>
                <div className="relative group">
                  <RegistrationDropdown
                    icon={BookOpen}
                    value={formData.curriculum}
                    placeholder="Main curriculum"
                    searchPlaceholder="Search curricula..."
                    onChange={(value) => handleSelectChange("curriculum", value)}
                    options={[
                      { value: "CBC", label: "CBC", description: "Competency Based Curriculum", group: "Curriculum", icon: BookOpenCheck },
                      { value: "8-4-4", label: "8-4-4", description: "Kenya's 8-4-4 system", group: "Curriculum", icon: BookOpen },
                      { value: "CBC and 8-4-4", label: "CBC and 8-4-4", description: "School offers both curricula", group: "Curriculum", icon: Layers },
                      { value: "Other", label: "Other curriculum", description: "We can discuss the right setup", group: "Curriculum", icon: Sparkles },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                  <RegistrationDropdown
                    icon={WalletCards}
                    value={formData.planId || RECOMMEND_PACKAGE}
                    placeholder="Subscription package (optional)"
                    searchPlaceholder="Search packages..."
                    onChange={(value) => handleSelectChange("planId", value === RECOMMEND_PACKAGE ? "" : value)}
                    emptyMessage={plansLoading ? "Loading owner-created plans…" : plansLoadError ? "Plans could not be loaded. Refresh this page and try again." : "No active plans are available yet."}
                    options={[
                      { value: RECOMMEND_PACKAGE, label: "Choose later (optional)", description: "We can help you select a package during onboarding", group: "Optional", icon: Sparkles },
                      ...plans.map((plan, index) => ({ value: plan.id, label: plan.name, description: `${plan.price ? `KES ${plan.price.toLocaleString()} / ${plan.billingCycle}` : "Free package"}${plan.description ? ` · ${plan.description}` : ""}`, group: "Owner-created packages", icon: [Package, Layers, Sparkles][index % 3] })),
                    ]}
                  />
                  <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-gray-400">
                    <span>{plansLoading ? "Loading packages created by the owner…" : plansLoadError ? "Packages are temporarily unavailable. You can continue without choosing one." : plans.length ? "Optional — choose a package or continue without one." : "No active packages yet. You can continue without choosing one."}</span>
                    {plansLoadError && <button type="button" onClick={() => setPlansReload(value => value + 1)} className="shrink-0 font-bold text-[#5C67F2]">Retry</button>}
                  </div>
                </div>
                <div className="relative group">
                  <RegistrationDropdown
                    icon={Building2}
                    value={formData.ownership}
                    placeholder="School ownership"
                    searchPlaceholder="Search ownership types..."
                    onChange={(value) => handleSelectChange("ownership", value)}
                    options={[
                      { value: "Private", label: "Private", group: "Ownership type", icon: House },
                      { value: "Public", label: "Public", group: "Ownership type", icon: Landmark },
                      { value: "Faith-based", label: "Faith-based", group: "Ownership type", icon: Church },
                      { value: "Community / NGO", label: "Community / NGO", group: "Ownership type", icon: Handshake },
                      { value: "Other", label: "Other", group: "Ownership type", icon: Building2 },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                  <RegistrationDropdown
                    icon={MapPin}
                    value={formData.county}
                    placeholder="School county"
                    searchPlaceholder="Search counties..."
                    onChange={(value) => handleSelectChange("county", value)}
                    options={counties.map((county) => ({ value: county, label: county, group: "Kenya counties" }))}
                  />
                </div>
                <div className="relative group">
                  <KeyRound className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                  <input id="taxPin" placeholder="KRA PIN (optional)" value={formData.taxPin} onChange={handleChange} maxLength={11} className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] transition-all text-[10px] text-gray-700 font-medium" />
                </div>
              </div>
              </div>
              )}

              {formStep === 3 && (
              <div className="space-y-3">
              <p className="text-[11px] font-bold text-gray-500">Your details</p>
              <div className="relative group">
                <User className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                <input
                  id="adminName"
                  placeholder="Full Name"
                  value={formData.adminName}
                  onChange={handleChange}
                  className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-4 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                  required
                />
              </div>

              <div className="relative group">
                <Mail className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                <input
                  id="adminEmail"
                  type="email"
                  placeholder="Email Address"
                  value={formData.adminEmail}
                  onChange={handleChange}
                  className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-4 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                  required
                />
              </div>

              <div className="relative group">
                <Phone className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                <input
                  id="adminPhone"
                  placeholder="Phone (e.g. +2547…)"
                  value={formData.adminPhone}
                  onChange={handleChange}
                  className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-4 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                  required
                />
              </div>

              <div className="relative group">
                <KeyRound className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                <input id="referralCode" placeholder="Referral Code (optional)" value={formData.referralCode} onChange={handleChange} className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-4 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="relative group">
                    <Lock className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                    <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="Password"
                    value={formData.password}
                    onChange={handleChange}
                    className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-8 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                    required
                    />
                    <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-400">
                        {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                </div>
                <div className="relative group">
                    <Lock className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2] transition-colors" />
                    <input
                    id="confirmPassword"
                    type={showConfirmPassword ? "text" : "password"}
                    placeholder="Confirm"
                    value={formData.confirmPassword}
                    onChange={handleChange}
                    className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-8 focus:outline-none focus:border-[#5C67F2] transition-all text-xs text-gray-700 font-medium"
                    required
                    />
                    <button type="button" onClick={() => setShowConfirmPassword(!showConfirmPassword)} className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-400">
                        {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                </div>
              </div>
            </div>
              )}
            </div>

            {formStep === 4 && (
              <div className="space-y-3 text-[11px] text-gray-600">
                <h3 className="text-sm font-black text-gray-800">Review your registration</h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 break-words border-y border-gray-200 py-3">
                  <p><span className="block text-[9px] uppercase text-gray-400">School</span><b>{formData.schoolName}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Subdomain</span><b>{formData.subdomain}.shulecloud.com</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Joining as</span><b>{formData.joinAs}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Looking for</span><b>{formData.lookingFor}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School email</span><b>{formData.schoolEmail}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School mobile</span><b>{formData.schoolPhone}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Education level</span><b>{formData.educationLevel}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Curriculum</span><b>{formData.curriculum}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">County</span><b>{formData.county}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Ownership</span><b>{formData.ownership}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Package</span><b>{plans.find((plan) => plan.id === formData.planId)?.name || "Recommend a package"}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Account owner</span><b>{formData.adminName}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Owner email</span><b>{formData.adminEmail}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Owner mobile</span><b>{formData.adminPhone}</b></p>
                  {formData.taxPin && <p><span className="block text-[9px] uppercase text-gray-400">KRA PIN</span><b>{formData.taxPin}</b></p>}
                  {formData.referralCode && <p><span className="block text-[9px] uppercase text-gray-400">Referral code</span><b>{formData.referralCode}</b></p>}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input type="checkbox" id="terms" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} className="w-3.5 h-3.5 rounded border-gray-300 text-[#5C67F2] focus:ring-[#5C67F2]" required />
                  <label htmlFor="terms" className="text-[10px] font-bold text-gray-400">Accept <Link to="/terms" className="text-[#5C67F2]">Terms</Link></label>
                </div>
              </div>
            )}

            <div className={`grid ${formStep === 1 ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
              {formStep > 1 && <button type="button" onClick={() => setFormStep((formStep - 1) as 1 | 2 | 3 | 4)} className="h-11 border border-gray-300 text-gray-600 font-bold rounded-lg flex items-center justify-center gap-2 transition-all text-sm"><ArrowRight className="w-4 h-4 rotate-180" /> Previous</button>}
              {formStep < 4 ? (
                <button type="button" onClick={nextFormStep} className="h-11 bg-[#5C67F2] hover:bg-[#4D58DB] text-white font-bold rounded-lg shadow-md flex items-center justify-center gap-2 transition-all transform active:scale-95 text-sm"><span>Next</span> <ArrowRight className="w-4 h-4" /></button>
              ) : (
                <button type="submit" disabled={isLoading} className="h-11 bg-[#5C67F2] hover:bg-[#4D58DB] text-white font-bold rounded-lg shadow-md flex items-center justify-center gap-2 transition-all transform active:scale-95 disabled:opacity-50 text-sm"><ArrowRight className="w-4 h-4" /> {isLoading ? "CREATING..." : "Sign Up"}</button>
              )}
            </div>
          </form>
          )}

          {/* Step 2 — Email OTP verification */}
          {step === "otp" && (
            <form onSubmit={verifyOtp} className="space-y-4">
              <div className="flex items-center gap-2 text-[#5C67F2]"><ShieldCheck className="w-5 h-5" /><h3 className="font-black text-sm">Verify your email</h3></div>
              <p className="text-[11px] text-gray-500">We sent a 6-digit code to <b>{formData.adminEmail}</b>. Enter it below.</p>
              <input value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="● ● ● ● ● ●" inputMode="numeric"
                className="w-full text-center tracking-[0.5em] text-lg font-black bg-transparent border-b-2 border-gray-300 py-2 focus:outline-none focus:border-[#5C67F2]" autoFocus />
              <button type="submit" disabled={isLoading || otp.length < 6} className="w-full h-11 bg-[#5C67F2] hover:bg-[#4D58DB] text-white font-bold rounded-lg shadow-md flex items-center justify-center gap-2 disabled:opacity-50 text-sm">
                <ShieldCheck className="w-4 h-4" /> {isLoading ? "VERIFYING…" : "Verify Email"}
              </button>
              <button type="button" onClick={resendOtp} className="w-full text-[11px] font-bold text-gray-500 flex items-center justify-center gap-1.5"><RefreshCw className="w-3 h-3" /> Resend code</button>
            </form>
          )}

          {/* Step 3 — Waiting for review + activation code */}
          {step === "waiting" && (
            <div className="space-y-4">
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4 text-center">
                <Clock className="w-8 h-8 text-amber-500 mx-auto mb-2" />
                <h3 className="font-black text-amber-800 text-sm">Waiting for Review</h3>
                <p className="text-[11px] text-amber-700 mt-1">Your email is verified. A ShuleCloud administrator is reviewing your registration and will issue an <b>activation code</b> (by email or directly to you).</p>
              </div>
              <form onSubmit={activate} className="space-y-3">
                <div className="relative group">
                  <KeyRound className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-[#5C67F2]" />
                  <input value={activationCode} onChange={e => setActivationCode(e.target.value.toUpperCase())} placeholder="Activation code (e.g. SCH-4827)"
                    className="w-full bg-transparent border-b border-gray-300 py-2 pl-7 pr-2 focus:outline-none focus:border-[#5C67F2] text-sm font-bold tracking-wide text-gray-700" />
                </div>
                <button type="submit" disabled={isLoading || !activationCode} className="w-full h-11 bg-[#5C67F2] hover:bg-[#4D58DB] text-white font-bold rounded-lg shadow-md flex items-center justify-center gap-2 disabled:opacity-50 text-sm">
                  <ArrowRight className="w-4 h-4" /> {isLoading ? "ACTIVATING…" : "Activate Account"}
                </button>
              </form>
              <p className="text-[10px] text-gray-400 text-center">Don't have a code yet? It will be provided once your school is reviewed.</p>
            </div>
          )}

          <div className="text-center pt-1">
            <Link to="/login" className="text-[11px] font-black text-gray-800 hover:text-[#5C67F2] transition-colors">
              Have an account? <span className="text-[#5C67F2]">Login</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Right Column - Brand & Image */}
      <div className="hidden lg:flex w-[45%] h-screen sticky top-0 self-start bg-[#20236D] relative flex-col items-center justify-center p-12 text-center text-white overflow-hidden">
        {/* Login Link */}
        <div className="absolute top-10 right-10 flex items-center gap-4">
            <span className="text-[11px] font-medium text-indigo-100">Already have an account?</span>
            <Link to="/login" className="px-4 py-1.5 bg-[#5C67F2] hover:bg-[#4D58DB] rounded-lg font-bold text-[11px] flex items-center gap-1.5 transition-all">
                <Lock className="w-3.5 h-3.5" /> Login
            </Link>
        </div>

        <div className="relative z-10 space-y-4 max-w-sm mt-12">
          <h2 className="text-3xl font-black tracking-tight leading-tight">Start Free Trial Today!</h2>
          <p className="text-sm text-indigo-100 leading-relaxed font-medium">
            Create your school <span className="text-white font-bold">dashboard</span> and start managing <span className="text-white font-bold">instantly</span>.
          </p>
        </div>

        {/* Hero Image */}
        <div className="relative mt-auto w-full max-w-lg aspect-square">
            <div className="absolute inset-0 bg-gradient-to-t from-[#20236D] via-transparent to-transparent z-10"></div>
            <img 
                src="/icons/muzamil.png"
                alt="Student learning with ShuleCloud"
                className="w-full h-full object-cover object-[center_30%] relative z-0 opacity-90 scale-110 translate-y-10"
            />
        </div>
      </div>
    </div>
  );
}
