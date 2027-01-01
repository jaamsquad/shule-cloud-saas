import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useRef } from "react";
import { GraduationCap, Eye, EyeOff, User, Lock, Mail, ArrowRight, Globe, Building2, Building, Phone, Clock, ShieldCheck, KeyRound, RefreshCw, MapPin, WalletCards, BookOpen, BookOpenCheck, Check, ChevronDown, School, LayoutDashboard, UsersRound, Baby, Layers, Library, House, Landmark, Church, Handshake, Package, Sparkles, Camera, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";
import "./marketing-visual.css";

type Step = "form" | "otp" | "waiting";
type PlanOption = { id: string; name: string; price: number; billingCycle: string; maxStudents: number | null; description?: string };
type SubdomainAvailability = "checking" | "available" | "taken" | "unknown";
const counties = ["Mombasa", "Kwale", "Kilifi", "Tana River", "Lamu", "Taita-Taveta", "Garissa", "Wajir", "Mandera", "Marsabit", "Isiolo", "Meru", "Tharaka-Nithi", "Embu", "Kitui", "Machakos", "Makueni", "Nyandarua", "Nyeri", "Kirinyaga", "Murang'a", "Kiambu", "Turkana", "West Pokot", "Samburu", "Trans Nzoia", "Uasin Gishu", "Elgeyo-Marakwet", "Nandi", "Baringo", "Laikipia", "Nakuru", "Narok", "Kajiado", "Kericho", "Bomet", "Kakamega", "Vihiga", "Bungoma", "Busia", "Siaya", "Kisumu", "Homa Bay", "Migori", "Kisii", "Nyamira", "Nairobi"];

function suggestSubdomains(schoolName: string): string[] {
  const base = schoolName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "school";
  const suffixes = base.endsWith("-school") ? ["", "-kenya", "-campus"] : ["", "-school", "-campus"];
  return [...new Set(suffixes.map((suffix) => `${base.slice(0, 63 - suffix.length).replace(/-+$/g, "")}${suffix}`))].slice(0, 3);
}

type RegistrationOption = { value: string; label: string; description?: string; group?: string; disabled?: boolean; icon?: LucideIcon };

function RegistrationInput({
  id, label, placeholder, value, onChange, required = false, type = "text", optional = false, autoComplete,
}: {
  id: string; label: string; placeholder: string; value: string;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  required?: boolean; type?: string; optional?: boolean; autoComplete?: string;
}) {
  return <label className="sc-register-field" htmlFor={id}>
    <span>{label}{optional && <small>optional</small>}</span>
    <input id={id} type={type} placeholder={placeholder} value={value} onChange={onChange} required={required} autoComplete={autoComplete} className="sc-register-control" />
  </label>;
}

function RegistrationDropdown({
  icon: _Icon,
  value,
  placeholder,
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
  const groups = [...new Set(options.map((option) => option.group || "Options"))];
  const label = placeholder === "Main curriculum" ? "Curriculum" : placeholder === "School county" ? "County" : placeholder.replace(/\s*\(optional\)/i, "");
  const prompt = placeholder === "Join as" ? "Select school type" : placeholder === "Looking for" ? "Select what you need" : `Select ${label}`;

  return (
    <label className="sc-register-field">
      <span>{label}{placeholder.toLowerCase().includes("optional") && <small>optional</small>}</span>
      <select aria-label={label} className="sc-register-control sc-register-control--select" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{prompt}</option>
        {groups.map((group) => {
          const grouped = options.filter((option) => (option.group || "Options") === group);
          return group && groups.length > 1
            ? <optgroup key={group} label={group}>{grouped.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}</optgroup>
            : grouped.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>);
        })}
      </select>
      {emptyMessage && options.length === 0 && <small className="sc-register-field__hint">{emptyMessage}</small>}
    </label>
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
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [otp, setOtp] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansLoadError, setPlansLoadError] = useState(false);
  const [plansReload, setPlansReload] = useState(0);
  const [subdomainAvailability, setSubdomainAvailability] = useState<Record<string, SubdomainAvailability>>({});

  const [formData, setFormData] = useState({
    joinAs: "School",
    lookingFor: "Complete School Management System",
    schoolName: "",
    subdomain: "",
    schoolEmail: "",
    schoolPhone: "",
    logo: "",
    targetLine: "",
    website: "",
    address: "",
    country: "Kenya",
    schoolType: "Day",
    genderComposition: "Mixed",
    schoolLevel: "All",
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
            maxStudents: plan?.maxStudents == null || plan?.maxStudents === "" ? null : Number(plan.maxStudents),
            description: String(plan?.description || ""),
          }))
          .filter((plan: PlanOption) => Boolean(plan.id));
        setPlans(available);
      })
      .catch(() => { if (active) setPlansLoadError(true); })
      .finally(() => { if (active) setPlansLoading(false); });
    return () => { active = false; };
  }, [plansReload]);

  const subdomainSuggestions = suggestSubdomains(formData.schoolName);
  useEffect(() => {
    const suggestions = suggestSubdomains(formData.schoolName);
    if (!suggestions.length || !formData.schoolName.trim()) {
      setSubdomainAvailability({});
      return;
    }
    let active = true;
    setSubdomainAvailability(Object.fromEntries(suggestions.map((candidate) => [candidate, "checking" as const])));
    const timer = window.setTimeout(() => {
      Promise.all(suggestions.map(async (candidate) => {
        try {
          const response = await api.get("/onboard/check-subdomain", { params: { subdomain: candidate } });
          return [candidate, response.data?.available ? "available" : "taken"] as const;
        } catch {
          return [candidate, "unknown"] as const;
        }
      })).then((results) => {
        if (active) setSubdomainAvailability(Object.fromEntries(results));
      });
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [formData.schoolName]);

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

  const handleLogoChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file for the school logo");
      return;
    }
    try {
      const url = URL.createObjectURL(file);
      try {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("That image could not be opened"));
          img.src = url;
        });
        const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare the logo image");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        setFormData((prev) => ({ ...prev, logo: canvas.toDataURL("image/png") }));
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error: any) {
      toast.error(error?.message || "Could not prepare that logo image");
    }
  };

  const nextFormStep = () => {
    if (formRef.current && !formRef.current.reportValidity()) return;
    if (formStep === 2) {
      const requiredSchoolFields: (keyof typeof formData)[] = ["schoolName", "subdomain", "schoolEmail", "schoolPhone", "logo", "address", "country", "educationLevel", "curriculum", "ownership", "county"];
      if (requiredSchoolFields.some((field) => !String(formData[field] || "").trim())) {
        toast.error("Please complete the required school details, including the school logo and address");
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
    <div className="sc-register-view min-h-screen flex bg-white font-sans">
      {/* Left Column - Form */}
      <div className="sc-register-main flex-1 min-h-screen flex flex-col justify-center items-center px-8 py-8 lg:px-12 bg-[#EFF6FF]">
        <div className="w-full max-w-[820px] space-y-5">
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
          <form ref={formRef} onSubmit={handleRegister} className="sc-register-form space-y-4">
            <div className="space-y-3">
              {formStep === 1 && (
                <section className="sc-register-step-fields">
                  <p className="sc-register-section-intro">Tell us what your school is looking for.</p>
                  <div className="sc-register-fields-grid">
                    <RegistrationDropdown
                      icon={Building2}
                      value={formData.joinAs}
                      placeholder="Join as"
                      searchPlaceholder="Search school types..."
                      onChange={(value) => handleSelectChange("joinAs", value)}
                      options={[
                        { value: "School", label: "Single school", group: "School type", icon: School },
                        { value: "Multi-campus school group", label: "School group", group: "School type", icon: Building },
                      ]}
                    />
                    <RegistrationDropdown
                      icon={BookOpen}
                      value={formData.lookingFor}
                      placeholder="Looking for"
                      searchPlaceholder="Search school tools..."
                      onChange={(value) => handleSelectChange("lookingFor", value)}
                      options={[
                        { value: "Complete School Management System", label: "Complete school system", group: "Platform setup", icon: LayoutDashboard },
                        { value: "Academics and CBC", label: "Academics and CBC", group: "Platform setup", icon: BookOpenCheck },
                        { value: "Fees and finance", label: "Fees and finance", group: "Platform setup", icon: WalletCards },
                        { value: "Parent and student portals", label: "Parent and student portals", group: "Platform setup", icon: UsersRound },
                      ]}
                    />
                  </div>
                </section>
              )}

              {formStep === 2 && (
                <section className="sc-register-step-fields">
                  <p className="sc-register-section-intro">School details</p>
                  <div className="sc-register-fields-grid">
                    <RegistrationInput id="schoolName" label="School Name" placeholder="Enter School Name" value={formData.schoolName} onChange={handleChange} required />
                    <RegistrationInput id="subdomain" label="School Subdomain" placeholder="Choose a school URL" value={formData.subdomain} onChange={handleChange} required />
                    {formData.schoolName.trim() && (
                      <div className="space-y-2" style={{ gridColumn: "1 / -1" }}>
                        <p className="text-[11px] font-semibold text-slate-600">Choose the school address that fits best, or keep editing the field above.</p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          {subdomainSuggestions.map((candidate) => {
                            const availability = subdomainAvailability[candidate] || "checking";
                            const selected = formData.subdomain === candidate;
                            return (
                              <button
                                key={candidate}
                                type="button"
                                disabled={availability === "taken"}
                                aria-pressed={selected}
                                onClick={() => setFormData((prev) => ({ ...prev, subdomain: candidate }))}
                                className={`min-w-0 rounded-lg border px-3 py-2 text-left transition-colors ${selected ? "border-[#5C67F2] bg-indigo-50" : "border-slate-200 bg-white hover:border-indigo-300"} disabled:cursor-not-allowed disabled:opacity-50`}
                              >
                                <span className="block truncate text-xs font-bold text-slate-700">{candidate}.shulecloud.com</span>
                                <span className={`mt-1 block text-[10px] ${availability === "available" ? "text-emerald-600" : availability === "taken" ? "text-rose-500" : "text-slate-400"}`}>
                                  {availability === "available" ? "Available" : availability === "taken" ? "Already in use" : availability === "checking" ? "Checking availability…" : "Availability unknown"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <RegistrationInput id="schoolEmail" label="School Email" placeholder="Valid email only" value={formData.schoolEmail} onChange={handleChange} type="email" required />
                    <RegistrationInput id="schoolPhone" label="School Mobile No." placeholder="Eg 0721000111" value={formData.schoolPhone} onChange={handleChange} type="tel" required />
                    <label className="sc-register-field" style={{ gridColumn: "1 / -1" }}>
                      <span>Institute Logo<small>required · square PNG/JPG (512×512 recommended)</small></span>
                      <div className="flex items-center gap-4 rounded-xl border border-dashed border-[#cbd6ea] bg-white/70 p-3">
                        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#eef2ff]">
                          {formData.logo ? <img src={formData.logo} alt="School logo preview" className="h-full w-full object-cover" /> : <Camera className="h-6 w-6 text-[#8b95a8]" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <button type="button" onClick={() => logoInputRef.current?.click()} className="rounded-lg bg-[#5C67F2] px-4 py-2 text-xs font-bold text-white hover:bg-[#4D58DB]">
                            {formData.logo ? "Change logo" : "Upload school logo"}
                          </button>
                          <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoChange} className="hidden" />
                          <p className="mt-1.5 text-[10px] font-medium text-gray-500">PNG or JPG. Images are resized before saving.</p>
                        </div>
                      </div>
                    </label>
                    <RegistrationInput id="targetLine" label="Target Line" placeholder="Your institute tagline" value={formData.targetLine} onChange={handleChange} optional />
                    <RegistrationInput id="website" label="Website" placeholder="https://www.yourschool.ac.ke" value={formData.website} onChange={handleChange} optional />
                    <RegistrationInput id="address" label="Physical Address" placeholder="School location or postal address" value={formData.address} onChange={handleChange} required />
                    <RegistrationDropdown
                      icon={Globe}
                      value={formData.country}
                      placeholder="Country"
                      searchPlaceholder="Search countries..."
                      onChange={(value) => handleSelectChange("country", value)}
                      options={["Kenya", "Uganda", "Tanzania", "Rwanda"].map((country) => ({ value: country, label: country, group: "Country" }))}
                    />
                    <RegistrationDropdown
                      icon={Building2}
                      value={formData.schoolType}
                      placeholder="School type"
                      searchPlaceholder="Search school types..."
                      onChange={(value) => handleSelectChange("schoolType", value)}
                      options={[
                        { value: "Boarding", label: "Boarding School", group: "School type" },
                        { value: "Day", label: "Day School", group: "School type" },
                        { value: "Mixed", label: "Mixed (Boarding & Day)", group: "School type" },
                      ]}
                    />
                    <RegistrationDropdown
                      icon={UsersRound}
                      value={formData.genderComposition}
                      placeholder="Gender composition"
                      searchPlaceholder="Search gender composition..."
                      onChange={(value) => handleSelectChange("genderComposition", value)}
                      options={[
                        { value: "Mixed", label: "Mixed (Boys & Girls)", group: "Gender composition" },
                        { value: "Boys", label: "Boys Only", group: "Gender composition" },
                        { value: "Girls", label: "Girls Only", group: "Gender composition" },
                      ]}
                    />
                    <RegistrationDropdown
                      icon={GraduationCap}
                      value={formData.schoolLevel}
                      placeholder="School level"
                      searchPlaceholder="Search school levels..."
                      onChange={(value) => handleSelectChange("schoolLevel", value)}
                      options={[
                        { value: "All", label: "All levels (Pre-Primary – Senior School)", group: "School level" },
                        { value: "Junior", label: "Junior school (Pre-Primary – Grade 9)", group: "School level" },
                        { value: "Senior", label: "Senior school (Grade 10 – 12)", group: "School level" },
                      ]}
                    />
                    <RegistrationDropdown
                      icon={GraduationCap}
                      value={formData.educationLevel}
                      placeholder="Education level"
                      searchPlaceholder="Search education levels..."
                      onChange={(value) => handleSelectChange("educationLevel", value)}
                      options={[
                        { value: "Early Childhood", label: "Early Childhood", group: "Education levels", icon: Baby },
                        { value: "Primary", label: "Primary", group: "Education levels", icon: School },
                        { value: "Junior School", label: "Junior School", group: "Education levels", icon: BookOpen },
                        { value: "Secondary", label: "Secondary", group: "Education levels", icon: GraduationCap },
                        { value: "College / TVET", label: "College / TVET", group: "Education levels", icon: Library },
                        { value: "Multiple levels", label: "Multiple levels", group: "Education levels", icon: Layers },
                      ]}
                    />
                    <RegistrationDropdown
                      icon={BookOpen}
                      value={formData.curriculum}
                      placeholder="Main curriculum"
                      searchPlaceholder="Search curricula..."
                      onChange={(value) => handleSelectChange("curriculum", value)}
                      options={[
                        { value: "CBC", label: "CBC", group: "Curriculum", icon: BookOpenCheck },
                        { value: "8-4-4", label: "8-4-4", group: "Curriculum", icon: BookOpen },
                        { value: "CBC and 8-4-4", label: "CBC and 8-4-4", group: "Curriculum", icon: Layers },
                        { value: "Other", label: "Other curriculum", group: "Curriculum", icon: Sparkles },
                      ]}
                    />
                    <div className="sc-register-field-group">
                      <RegistrationDropdown
                        icon={WalletCards}
                        value={formData.planId}
                        placeholder="Subscription package (optional)"
                        searchPlaceholder="Search packages..."
                        onChange={(value) => handleSelectChange("planId", value)}
                        emptyMessage={plansLoading ? "Loading owner-created plans…" : plansLoadError ? "Plans could not be loaded. Refresh this page and try again." : "No active plans are available yet."}
                        options={plans.map((plan) => ({
                          value: plan.id,
                          label: `${plan.name} — ${plan.price ? `KES ${plan.price.toLocaleString()} / ${plan.billingCycle}` : "Free package"} · ${plan.maxStudents != null ? `Up to ${plan.maxStudents.toLocaleString()} students` : "Unlimited students"}`,
                          group: "Owner-created packages",
                        }))}
                      />
                      <div className="sc-register-field__hint-row">
                        <span>{plansLoading ? "Loading packages created by the owner…" : plansLoadError ? "Packages are temporarily unavailable. You can continue without choosing one." : plans.length ? "Optional — choose a package or continue without one." : "No active packages yet. You can continue without choosing one."}</span>
                        {plansLoadError && <button type="button" onClick={() => setPlansReload(value => value + 1)}>Retry</button>}
                      </div>
                    </div>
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
                    <RegistrationDropdown
                      icon={MapPin}
                      value={formData.county}
                      placeholder="School county"
                      searchPlaceholder="Search counties..."
                      onChange={(value) => handleSelectChange("county", value)}
                      options={counties.map((county) => ({ value: county, label: county, group: "Kenya counties" }))}
                    />
                    <RegistrationInput id="taxPin" label="School Tax PIN (KRA PIN)" placeholder="Optional" value={formData.taxPin} onChange={handleChange} optional />
                  </div>
                </section>
              )}

              {formStep === 3 && (
                <section className="sc-register-step-fields">
                  <p className="sc-register-section-intro">Your details</p>
                  <div className="sc-register-fields-grid">
                    <RegistrationInput id="adminName" label="Your Name" placeholder="Eg John Doe" value={formData.adminName} onChange={handleChange} required autoComplete="name" />
                    <RegistrationInput id="adminEmail" label="Your Email" placeholder="Valid email only" value={formData.adminEmail} onChange={handleChange} type="email" required autoComplete="email" />
                    <RegistrationInput id="adminPhone" label="Your Mobile No." placeholder="Eg 0721000111" value={formData.adminPhone} onChange={handleChange} type="tel" required autoComplete="tel" />
                    <RegistrationInput id="referralCode" label="Referral Code" placeholder="Optional" value={formData.referralCode} onChange={handleChange} optional />
                    <label className="sc-register-field sc-register-password-field">
                      <span>Your Password</span>
                      <div>
                        <input id="password" type={showPassword ? "text" : "password"} placeholder="Enter Password" value={formData.password} onChange={handleChange} required autoComplete="new-password" className="sc-register-control" />
                        <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff /> : <Eye />}</button>
                      </div>
                    </label>
                    <label className="sc-register-field sc-register-password-field">
                      <span>Confirm Password</span>
                      <div>
                        <input id="confirmPassword" type={showConfirmPassword ? "text" : "password"} placeholder="Confirm Password" value={formData.confirmPassword} onChange={handleChange} required autoComplete="new-password" className="sc-register-control" />
                        <button type="button" aria-label={showConfirmPassword ? "Hide password" : "Show password"} onClick={() => setShowConfirmPassword(!showConfirmPassword)}>{showConfirmPassword ? <EyeOff /> : <Eye />}</button>
                      </div>
                    </label>
                  </div>
                </section>
              )}
            </div>
            {formStep === 4 && (
              <div className="space-y-3 text-[11px] text-gray-600">
                <h3 className="text-sm font-black text-gray-800">Review your registration</h3>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 break-words border-y border-gray-200 py-3">
                  <p><span className="block text-[9px] uppercase text-gray-400">School</span><b>{formData.schoolName}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Institute logo</span><b>{formData.logo ? "Uploaded" : "Missing"}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Subdomain</span><b>{formData.subdomain}.shulecloud.com</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Joining as</span><b>{formData.joinAs}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Looking for</span><b>{formData.lookingFor}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School email</span><b>{formData.schoolEmail}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School mobile</span><b>{formData.schoolPhone}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Address</span><b>{formData.address}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Country</span><b>{formData.country}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Target line</span><b>{formData.targetLine || "—"}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Website</span><b>{formData.website || "—"}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School type</span><b>{formData.schoolType}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">Gender composition</span><b>{formData.genderComposition}</b></p>
                  <p><span className="block text-[9px] uppercase text-gray-400">School level</span><b>{formData.schoolLevel}</b></p>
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
