"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, UserRound, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";

// Dashboard-only "Complete your profile" dialog, in the dashboard's blue theme. It opens once per browser session
// when a profile field is missing (most often after a Google sign-in, which brings only the email and name) and
// can be closed with "Skip for now"; the profile card keeps a "Complete your profile" link to reopen it.
// Saves to the user's own record in the Zep Research `users` collection (country goes in `location`).

const TYPES = [
  ["academic", "Academic / researcher"],
  ["corporate", "Industry / corporate"],
  ["medical", "Medical professional"],
  ["non_researcher", "Student / other"],
];

const PHONE = /^\+?[0-9 ()\-.]{6,32}$/;

const organisationOf = (user) => (user?.researcher_type === "corporate" ? user?.company || user?.institution : user?.institution || user?.company) || "";

const valuesOf = (user) => ({
  name: user?.name || "",
  phone_no: user?.phone_no || "",
  location: user?.location || "",
  researcher_type: user?.researcher_type || "",
  organisation: organisationOf(user),
  position: user?.position || "",
});

export const profileIncomplete = (user) => Boolean(user) && Object.values(valuesOf(user)).some((value) => !String(value).trim());

const FIELDS = {
  name: ["Full name", "name", "text", "As it should appear on certificates and receipts."],
  phone_no: ["Phone number", "tel", "tel", "With country code, like +66 2 123 4567."],
  location: ["Country", "country-name", "text", ""],
  organisation: ["Institution or organization", "organization", "text", ""],
  position: ["Designation", "organization-title", "text", "For example Professor, PhD student, Engineer."],
};

function validate(values) {
  const errors = {};
  if (!values.name.trim()) errors.name = "Enter your full name.";
  if (!values.phone_no.trim()) errors.phone_no = "Enter your phone number.";
  else if (!PHONE.test(values.phone_no.trim())) errors.phone_no = "Enter a phone number with its country code, like +66 2 123 4567.";
  if (values.location.trim().length < 2) errors.location = "Enter your country.";
  if (!values.researcher_type) errors.researcher_type = "Choose the option that fits you best.";
  if (!values.organisation.trim()) errors.organisation = "Enter your institution or organization.";
  if (!values.position.trim()) errors.position = "Enter your designation.";
  return errors;
}

const INPUT =
  "w-full rounded-lg border border-[#d7def0] bg-white px-3.5 py-2.5 text-[15px] text-[#14213d] outline-none transition focus:border-[#1a5fe0] focus:ring-3 focus:ring-[#1a5fe0]/15 aria-[invalid=true]:border-[#d92d20]";

export default function ProfileDialog({ open, onClose }) {
  const { user, updateProfile } = useAuth();
  const dialog = useRef(null);
  const [values, setValues] = useState(valuesOf(user));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setValues(valuesOf(user));
      setErrors({});
      setFormError("");
      if (!dialog.current?.open) dialog.current?.showModal();
    } else if (dialog.current?.open) dialog.current.close();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const onChange = (event) => {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError("Some details need attention. Each one is marked below.");
      document.getElementById(`profile-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setBusy(true);
    setFormError("");
    const organisation = values.organisation.trim();
    try {
      await updateProfile({
        name: values.name.trim(),
        phone_no: values.phone_no.trim(),
        location: values.location.trim(),
        researcher_type: values.researcher_type,
        position: values.position.trim(),
        ...(values.researcher_type === "corporate" ? { company: organisation } : { institution: organisation }),
      });
      dialog.current?.close();
    } catch (error) {
      console.error("[profile]", error?.response || error);
      setFormError("Your details could not be saved just now. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const text = (name) => {
    const [label, autoComplete, type, hint] = FIELDS[name];
    const id = `profile-${name}`;
    return (
      <Labelled key={name} id={id} label={label} error={errors[name]} hint={hint}>
        <input
          id={id}
          name={name}
          type={type}
          maxLength={150}
          autoComplete={autoComplete}
          value={values[name]}
          onChange={onChange}
          aria-invalid={Boolean(errors[name])}
          className={INPUT}
        />
      </Labelled>
    );
  };

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && !busy && dialog.current.close()}
      aria-labelledby="profile-title"
      className="m-auto w-[min(560px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-2xl border border-[#e3e9f4] bg-white p-0 font-[family-name:var(--font-geist-sans)] text-[#14213d] shadow-[0_24px_60px_rgba(10,31,92,0.25)] backdrop:bg-[#0a1f5c]/45 backdrop:backdrop-blur-[2px]"
    >
      {user ? (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="relative bg-gradient-to-r from-[#0d2f7a] to-[#1a5fe0] px-6 py-5 text-white">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              disabled={busy}
              aria-label="Close"
              className="absolute top-4 right-4 grid h-9 w-9 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15">
                <UserRound aria-hidden="true" className="h-6 w-6" />
              </span>
              <div>
                <h2 id="profile-title" className="text-[21px] font-bold">
                  Complete your profile
                </h2>
                <p className="text-[14px] text-white/85">Used for your registrations, receipts and certificates.</p>
              </div>
            </div>
          </div>

          <form onSubmit={onSubmit} noValidate aria-busy={busy} className="grid gap-4 overflow-y-auto px-6 py-5">
            {formError ? (
              <p role="alert" className="rounded-lg bg-[#fdecec] px-4 py-2.5 text-[14px] font-medium text-[#b42318]">
                {formError}
              </p>
            ) : null}

            <Labelled id="profile-email" label="Email">
              <input id="profile-email" value={user.email || ""} readOnly className={`${INPUT} bg-[#f3f6fb] text-[#4a5a7a]`} />
            </Labelled>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{text("name")}</div>
              {text("phone_no")}
              {text("location")}
            </div>

            <Labelled id="profile-researcher_type" label="You are" error={errors.researcher_type}>
              <div className="relative">
                <select
                  id="profile-researcher_type"
                  name="researcher_type"
                  value={values.researcher_type}
                  onChange={onChange}
                  aria-invalid={Boolean(errors.researcher_type)}
                  className={`${INPUT} appearance-none pr-10`}
                >
                  <option value="" disabled>
                    Choose one
                  </option>
                  {TYPES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-[#4a5a7a]" />
              </div>
            </Labelled>

            {text("organisation")}
            {text("position")}

            <div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => dialog.current?.close()}
                disabled={busy}
                className="rounded-lg px-5 py-2.5 text-[15px] font-semibold text-[#4a5a7a] transition hover:bg-[#f3f6fb]"
              >
                Skip for now
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1a5fe0] px-6 py-2.5 text-[15px] font-semibold text-white shadow-[0_4px_12px_rgba(26,95,224,0.3)] transition hover:bg-[#164fc0] disabled:cursor-wait disabled:opacity-70"
              >
                {busy ? "Saving…" : "Save profile"}
                <ArrowRight aria-hidden="true" className="h-4 w-4" strokeWidth={2.4} />
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </dialog>
  );
}

function Labelled({ id, label, error, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-semibold text-[#24324f]">
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-[13px] font-medium text-[#d92d20]">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-[13px] text-[#6b7a99]">{hint}</p>
      ) : null}
    </div>
  );
}
