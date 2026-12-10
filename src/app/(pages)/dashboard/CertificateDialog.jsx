"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Award, CheckCircle2, ChevronDown, Download, Sparkles, X } from "lucide-react";
import pb from "@/lib/zep-pocketbase";
import { useAuth } from "@/context/AuthContext";
import { CONFERENCE } from "@/constants/conference";
import { spanParts, tidy } from "@/lib/dashboard";
import { drawCertificate, certificatePdfBlob, saveCertificateFile, loadCertificateAssets, storeCertificatePdf } from "@/lib/certificate";

// Certificate generator, in the dashboard's blue theme: check the name, choose Participant or Presenter (and the
// paper), then Generate. Generating (1) records the certificate in conf_certificates, (2) draws the PDF with its
// number and verification code, (3) stores the PDF on that record in PocketBase (status "generated") and (4)
// downloads it. Once stored, the button downloads that stored copy, so every download is the same official file.

const ROLES = [
  ["participation", "Participant"],
  ["presentation", "Presenter"],
];

const INPUT =
  "w-full rounded-lg border border-[#d7def0] bg-white px-3.5 py-2.5 text-[15px] text-[#14213d] outline-none transition focus:border-[#1a5fe0] focus:ring-3 focus:ring-[#1a5fe0]/15 aria-[invalid=true]:border-[#d92d20] disabled:bg-[#f3f6fb] disabled:text-[#4a5a7a]";

function downloadUrl(href) {
  const a = document.createElement("a");
  a.href = href;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function CertificateDialog({ registration, papers, certificates, onClose, onIssued }) {
  const { user } = useAuth();
  const dialog = useRef(null);
  const canvas = useRef(null);
  const [assets, setAssets] = useState(null);
  const [assetsError, setAssetsError] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState("participation");
  const [paperId, setPaperId] = useState("");
  const [step, setStep] = useState(""); // what the Generate button is doing right now
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [nameError, setNameError] = useState("");
  const busy = Boolean(step);

  const conference = registration?.expand?.conference;
  const ownPapers = useMemo(
    () => papers.filter((p) => tidy(p.paper_title) && (!registration?.conference || p.conference === registration.conference)),
    [papers, registration],
  );
  const issued = registration ? certificates.find((c) => c.registration === registration.id && c.certificate_type === type) : null;
  const stored = Boolean(issued?.pdf);
  const rejected = issued?.status === "rejected";

  // Open, and reset the form for this registration.
  useEffect(() => {
    if (!registration) {
      if (dialog.current?.open) dialog.current.close();
      return;
    }
    const presenter = ownPapers.length > 0;
    setName(tidy(registration.fullname) || tidy(user?.name));
    setType(presenter ? "presentation" : "participation");
    setPaperId(presenter ? ownPapers[0].id : "");
    setError("");
    setNotice("");
    setNameError("");
    if (!dialog.current?.open) dialog.current?.showModal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registration]);

  useEffect(() => {
    if (!registration || assets) return;
    loadCertificateAssets()
      .then(setAssets)
      .catch(() => setAssetsError(true));
  }, [registration, assets]);

  const paper = type === "presentation" ? ownPapers.find((p) => p.id === paperId) : null;
  const printedName = stored ? tidy(issued.name_on_certificate) || tidy(name) : tidy(name);
  const data = registration
    ? {
        name: printedName || "Your name",
        role: type === "presentation" ? "Presenter" : "Participant",
        paperTitle: stored ? tidy(issued.paper_title) : paper ? tidy(paper.paper_title) : "",
        conferenceTitle: tidy(conference?.title) || CONFERENCE.name.trim(),
        shortForm: tidy(conference?.short_form) || "ICSIFT",
        dates: spanParts(conference),
        venue: tidy(conference?.Venue) || CONFERENCE.venue.location.trim(),
        cpdHours: conference?.cpd_accredited && conference?.cpd_hours ? conference.cpd_hours : null,
        certificateNo: issued?.certificate_no || "",
        verificationCode: issued?.verification_code || "",
      }
    : null;

  // Redraw the preview on every change.
  useEffect(() => {
    if (data && assets && canvas.current) drawCertificate(canvas.current, data, assets, 1);
  });

  const generate = async () => {
    setError("");
    setNotice("");

    // Already generated and stored: download the stored copy.
    if (stored) {
      downloadUrl(pb.files.getURL(issued, issued.pdf, { download: 1 }));
      return;
    }
    if (!tidy(name)) {
      setNameError("Enter the name to print on the certificate.");
      document.getElementById("cert-name")?.focus();
      return;
    }
    if (type === "presentation" && !paper) {
      setError("Choose the paper you presented.");
      return;
    }

    try {
      // 1. The certificate record (number and verification code come from PocketBase).
      setStep("Creating certificate…");
      let record = issued;
      if (!record) {
        try {
          record = await pb.collection("conf_certificates").create({
            user: user.id,
            registration: registration.id,
            certificate_type: type,
            status: "requested",
            generation_method: "template",
            issue_date: new Date().toISOString(),
            name_on_certificate: tidy(name),
            paper_title: paper ? tidy(paper.paper_title) : "",
          });
        } catch (createError) {
          // Already issued (unique per registration and type) but missing from the list: fetch it.
          record = await pb
            .collection("conf_certificates")
            .getFirstListItem(pb.filter("registration = {:r} && certificate_type = {:t}", { r: registration.id, t: type }), { requestKey: null })
            .catch(() => {
              throw createError;
            });
        }
        onIssued(record);
      }
      if (record.status === "rejected") {
        setError(tidy(record.rejection_reason) || "This certificate was declined. Contact info@icsift.com for details.");
        return;
      }
      if (record.pdf) {
        downloadUrl(pb.files.getURL(record, record.pdf, { download: 1 }));
        return;
      }

      // 2. Draw the PDF.
      setStep("Generating PDF…");
      const out = document.createElement("canvas");
      const final = { ...data, name: tidy(name), certificateNo: record.certificate_no, verificationCode: record.verification_code };
      drawCertificate(out, final, assets, 1.5);
      const blob = certificatePdfBlob(out);

      // 3. Store it in PocketBase, 4. download it.
      setStep("Saving to your account…");
      const { record: saved, error: storeError } = await storeCertificatePdf(record, blob, pb.authStore.token);
      if (saved) {
        onIssued(saved);
        setNotice(`Certificate no. ${saved.certificate_no} generated and saved to your account.`);
      } else {
        setError(`Your certificate was downloaded but NOT saved to your account: ${storeError} Generate again later to save it.`);
      }
      saveCertificateFile(blob, final);
    } catch (e) {
      console.error("[certificate]", e?.response || e);
      setError("Your certificate could not be generated just now. Please try again, or contact info@icsift.com.");
    } finally {
      setStep("");
    }
  };

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && !busy && dialog.current.close()}
      aria-labelledby="certificate-title"
      className="m-auto w-[min(1120px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-2xl border border-[#e3e9f4] bg-white p-0 font-[family-name:var(--font-geist-sans)] text-[#14213d] shadow-[0_24px_60px_rgba(10,31,92,0.25)] backdrop:bg-[#0a1f5c]/45 backdrop:backdrop-blur-[2px]"
    >
      {registration ? (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="relative bg-gradient-to-r from-[#0d2f7a] to-[#1a5fe0] px-6 py-5 text-white">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              disabled={busy}
              aria-label="Close certificate"
              className="absolute top-4 right-4 grid h-9 w-9 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-3 pr-12">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15">
                <Award aria-hidden="true" className="h-6 w-6" />
              </span>
              <div>
                <h2 id="certificate-title" className="text-[21px] font-bold">
                  {stored ? "Your certificate" : "Generate your certificate"}
                </h2>
                <p className="text-[14px] text-white/85">
                  {stored ? "Generated and saved to your account. Download it at any time." : "The name prints exactly as you type it. Check spelling, titles and accents first."}
                </p>
              </div>
            </div>
          </div>

          <div className="grid gap-6 overflow-y-auto px-6 py-6 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
            <div className="grid content-start gap-5">
              <div>
                <label htmlFor="cert-name" className="mb-1.5 block text-[14px] font-semibold text-[#24324f]">
                  Name on the certificate
                </label>
                <input
                  id="cert-name"
                  value={stored ? printedName : name}
                  maxLength={80}
                  disabled={stored || busy}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameError("");
                  }}
                  autoComplete="name"
                  aria-invalid={Boolean(nameError)}
                  className={INPUT}
                />
                <p className={`mt-1 text-[13px] ${nameError ? "font-medium text-[#d92d20]" : "text-[#6b7a99]"}`}>
                  {nameError || (stored ? "The name is fixed once the certificate is generated." : "Include any title you want shown, like Dr. or PhD.")}
                </p>
              </div>

              <fieldset>
                <legend className="mb-1.5 text-[14px] font-semibold text-[#24324f]">Certificate for</legend>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#eef2f9] p-1">
                  {ROLES.map(([value, label]) => {
                    const off = (value === "presentation" && !ownPapers.length) || busy;
                    const on = type === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={on}
                        disabled={off}
                        onClick={() => setType(value)}
                        className={`rounded-md py-2 text-[14px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                          on ? "bg-white text-[#1a5fe0] shadow-sm" : "text-[#4a5a7a] hover:text-[#14213d]"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {!ownPapers.length ? <p className="mt-1 text-[13px] text-[#6b7a99]">Presenter needs a paper submitted from this account.</p> : null}
              </fieldset>

              {type === "presentation" && ownPapers.length && !stored ? (
                <div>
                  <label htmlFor="cert-paper" className="mb-1.5 block text-[14px] font-semibold text-[#24324f]">
                    Paper presented
                  </label>
                  <div className="relative">
                    <select id="cert-paper" value={paperId} disabled={busy} onChange={(e) => setPaperId(e.target.value)} className={`${INPUT} appearance-none pr-10`}>
                      {ownPapers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {tidy(p.paper_title)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-[#4a5a7a]" />
                  </div>
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-lg bg-[#fdecec] px-4 py-2.5 text-[14px] font-medium text-[#b42318]">
                  {rejected ? tidy(issued.rejection_reason) || error : error}
                </p>
              ) : null}
              {notice ? (
                <p role="status" className="flex gap-2 rounded-lg bg-[#e3f6e9] px-4 py-2.5 text-[14px] font-medium text-[#1e6b3f]">
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  {notice}
                </p>
              ) : null}

              <button
                type="button"
                onClick={generate}
                disabled={busy || !assets || rejected}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1a5fe0] px-6 py-3 text-[15px] font-semibold text-white shadow-[0_4px_12px_rgba(26,95,224,0.3)] transition hover:bg-[#164fc0] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {stored ? <Download aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={2.2} /> : <Sparkles aria-hidden="true" className={`h-[18px] w-[18px] ${busy ? "animate-pulse" : ""}`} strokeWidth={2.2} />}
                {step || (stored ? "Download certificate" : "Generate certificate")}
              </button>
              {rejected ? <p className="text-[13px] text-[#b42318]">This certificate was declined. Contact info@icsift.com.</p> : null}
              {issued && !rejected ? (
                <dl className="grid grid-cols-2 gap-2 text-[13px]">
                  <div className="rounded-lg bg-[#f6f8fc] px-3 py-2">
                    <dt className="text-[#6b7a99]">Certificate no.</dt>
                    <dd className="font-semibold">{issued.certificate_no}</dd>
                  </div>
                  <div className="rounded-lg bg-[#f6f8fc] px-3 py-2">
                    <dt className="text-[#6b7a99]">Verification code</dt>
                    <dd className="font-semibold">{issued.verification_code}</dd>
                  </div>
                </dl>
              ) : null}
            </div>

            <div>
              <p className="mb-1.5 text-[14px] font-semibold text-[#24324f]">Preview</p>
              <div className="rounded-xl border border-[#e3e9f4] bg-[#f3f6fb] p-2 sm:p-3">
                {assetsError ? (
                  <p className="px-4 py-10 text-[15px]">The preview could not load. Refresh the page and try again.</p>
                ) : assets ? (
                  <canvas ref={canvas} role="img" aria-label={`Certificate preview for ${data?.name}`} className="block h-auto w-full rounded-md shadow-sm" />
                ) : (
                  <div className="aspect-[1600/1131] animate-pulse rounded-md bg-white" aria-busy="true" />
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
