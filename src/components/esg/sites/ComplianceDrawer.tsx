import { useEffect, useRef, useState } from "react";
import { Ban, Check, FileText, Trash2, UploadCloud, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import {
  DOC_TYPES,
  docTypeLabel,
  companyLabel,
  personName,
  allTeamRoles,
  teamRoleLabel,
  type ComplianceDocument,
  type DocType,
} from "@/lib/esg-sites";
import { useEsg } from "../primitives";
import { StatusPill } from "./ChecklistView";
import { SHOW_LEGACY_ESG } from "@/lib/esg-modules";
import { ESG_DATA_SOURCE } from "@/lib/esg-api";
import { uploadFile } from "@/lib/esg-files";
import { FileLink } from "../FileField";

/** Stand-in for the signed-in user until auth is wired: maintainer uploads, approver verifies. */
export function useActor() {
  const { role, access } = useEsg();
  // New approach: the person's ESG permissions (Setup → Users & access); the
  // backend enforces the same keys.
  if (!SHOW_LEGACY_ESG)
    return {
      id: access.me ?? "me",
      canUpload: access.can("document.upload"),
      canVerify: access.can("document.review"),
      // An Admin may review and accept their own upload; others need a second person.
      canReviewOwn: access.role === "admin",
      canAddSite: access.can("site.add"),
      canDeleteSite: access.can("site.delete"),
    };
  return {
    id: role === "approver" ? "kavita" : "priya",
    canUpload: role !== "viewer",
    canVerify: role === "approver",
    canReviewOwn: false,
    canAddSite: role !== "viewer",
    canDeleteSite: false,
  };
}

function addMonths(iso: string, months: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function fmtSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type ReasonAsk = { kind: "reject" | "withdraw" | "na"; docId?: string } | null;

export function ComplianceDrawer({
  siteComplianceId,
  onClose,
}: {
  siteComplianceId: string | null;
  onClose: () => void;
}) {
  const { sites } = useEsg();
  const actor = useActor();
  const v = siteComplianceId ? sites.view(siteComplianceId) : null;
  const site = v?.sc.siteId ? sites.state.sites.find((s) => s.id === v.sc.siteId) : undefined;

  // upload form
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; size: string; raw?: File } | null>(null);
  const [sending, setSending] = useState(false);
  const [docType, setDocType] = useState<DocType>("certificate");
  const [refNo, setRefNo] = useState("");
  const [issueDate, setIssueDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [ask, setAsk] = useState<ReasonAsk>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    setFile(null);
    setDocType("certificate");
    setRefNo("");
    setIssueDate("");
    setExpiryDate("");
    setAsk(null);
    setReason("");
    if (fileRef.current) fileRef.current.value = "";
  }, [siteComplianceId]);

  if (!v) {
    return (
      <Sheet open={false} onOpenChange={(o) => !o && onClose()}>
        <SheetContent />
      </Sheet>
    );
  }

  const { item, sc } = v;
  const holder = site ? site.name : `${companyLabel(sites.state, sc.entityId)} · company`;
  const needsExpiry = item.hasExpiry && docType === "certificate";
  const canSubmitUpload =
    !!file && refNo.trim() !== "" && issueDate !== "" && (!needsExpiry || expiryDate !== "");

  const submitUpload = async () => {
    if (!file || sending) return;
    // API mode: send the file to storage first; the record keeps its key.
    let storageKey: string | undefined;
    if (ESG_DATA_SOURCE === "api" && file.raw) {
      setSending(true);
      try {
        storageKey = (await uploadFile(file.raw)).fileKey;
      } catch (e) {
        toast.error("Upload failed", { description: e instanceof Error ? e.message : String(e) });
        setSending(false);
        return;
      }
    }
    await sites
      .uploadDocument(
        sc.id,
        {
          docType,
          fileName: file.name,
          fileSize: file.size,
          storageKey,
          refNo: refNo.trim(),
          issueDate,
          expiryDate: needsExpiry ? expiryDate : undefined,
        },
        actor.id,
      )
      .then(() => {
        toast.success("Uploaded", { description: "Sent to the ESG team for verification." });
        setFile(null);
        setRefNo("");
        setIssueDate("");
        setExpiryDate("");
        if (fileRef.current) fileRef.current.value = "";
      })
      .finally(() => setSending(false))
      .catch(() => {
        /* the hook already showed the error */
      });
  };

  const confirmReason = async () => {
    if (!ask || !reason.trim()) return;
    try {
      if (ask.kind === "reject" && ask.docId) {
        await sites.rejectDocument(ask.docId, reason.trim(), actor.id);
        toast("Rejected", { description: "Returned to the owner with your reason." });
      } else if (ask.kind === "withdraw" && ask.docId) {
        await sites.withdrawDocument(ask.docId, reason.trim(), actor.id);
        toast("Withdrawn", {
          description: "Hidden from the checklist and reports, kept for audit.",
        });
      } else if (ask.kind === "na") {
        await sites.markNotApplicable(sc.id, reason.trim());
        toast("Marked not applicable");
      }
      setAsk(null);
      setReason("");
    } catch {
      /* the hook already showed the error; keep the dialog open */
    }
  };

  const del = async (d: ComplianceDocument) => {
    if (await sites.deleteDocument(d.id))
      toast("Deleted", { description: `Version ${d.version} removed.` });
  };

  return (
    <Sheet open={!!siteComplianceId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[560px]">
        <SheetHeader className="space-y-1.5 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={v.status} />
            {v.renewalPending && (
              <span className="text-[11px] font-medium text-primary">
                Renewal awaiting verification
              </span>
            )}
          </div>
          <SheetTitle className="text-[18px]">{item.name}</SheetTitle>
          <SheetDescription>
            {holder} · {item.authority}
          </SheetDescription>
        </SheetHeader>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border/60 p-3 text-[12px]">
          <dt className="text-muted-foreground">Owner</dt>
          <dd>
            {sc.ownerName || personName(sc.ownerId)}{" "}
            <span className="text-muted-foreground">
              ({teamRoleLabel(item.ownerRole, allTeamRoles(sites.state))})
            </span>
          </dd>
          <dt className="text-muted-foreground">Validity</dt>
          <dd>{item.hasExpiry ? `${item.validityMonths ?? "—"} months` : "No expiry"}</dd>
          <dt className="text-muted-foreground">Alert before expiry</dt>
          <dd>{item.hasExpiry ? `${item.leadDays} days` : "—"}</dd>
          <dt className="text-muted-foreground">Required from</dt>
          <dd>{item.requiredFrom === "cod" ? "COD (operations)" : "Onboarding"}</dd>
          {v.effective && (
            <>
              <dt className="text-muted-foreground">In force</dt>
              <dd>
                v{v.effective.version} · {v.effective.refNo} ·{" "}
                {v.effective.expiryDate
                  ? `expires ${fmtDate(v.effective.expiryDate)}`
                  : "no expiry"}
              </dd>
            </>
          )}
        </dl>

        {/* applicability */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {sc.applicability === "not_applicable" ? (
            <>
              <span className="text-[12px] text-muted-foreground">
                Not applicable: {sc.naReason}
              </span>
              {actor.canUpload && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void sites.markApplicable(sc.id).catch(() => {})}
                >
                  <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Mark applicable again
                </Button>
              )}
            </>
          ) : (
            actor.canUpload &&
            !v.effective && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => setAsk({ kind: "na" })}
              >
                <Ban className="mr-1.5 h-3.5 w-3.5" /> Mark not applicable
              </Button>
            )
          )}
        </div>

        {ask && (
          <div className="mt-3 space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-3">
            <Label htmlFor="reason" className="text-[12px]">
              {ask.kind === "reject"
                ? "Why is this document rejected?"
                : ask.kind === "withdraw"
                  ? "Why is this verified document being withdrawn?"
                  : "Why doesn't this legal item apply here?"}
            </Label>
            <Textarea
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={confirmReason} disabled={!reason.trim()}>
                Confirm
              </Button>
            </div>
          </div>
        )}

        {/* upload */}
        {sc.applicability !== "not_applicable" && actor.canUpload && (
          <section className="mt-5 space-y-3">
            <h3 className="text-[13px] font-semibold">
              {v.effective ? "Upload a renewal or supporting document" : "Upload document"}
            </h3>
            <div className="space-y-3 rounded-xl border border-border/60 p-3">
              <div>
                <Label htmlFor="file" className="text-[12px]">
                  File
                </Label>
                <Input
                  id="file"
                  ref={fileRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.docx"
                  className="mt-1 text-[12px]"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    setFile(f ? { name: f.name, size: fmtSize(f.size), raw: f } : null);
                  }}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-[12px]">Document type</Label>
                  <Select value={docType} onValueChange={(x) => setDocType(x as DocType)}>
                    <SelectTrigger className="mt-1 h-9 text-[12.5px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DOC_TYPES.map((d) => (
                        <SelectItem key={d.key} value={d.key}>
                          {d.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="refno" className="text-[12px]">
                    Reference number
                  </Label>
                  <Input
                    id="refno"
                    value={refNo}
                    onChange={(e) => setRefNo(e.target.value)}
                    className="mt-1 h-9"
                  />
                </div>
                <div>
                  <Label htmlFor="issue" className="text-[12px]">
                    {docType === "certificate" ? "Issue date" : "Document date"}
                  </Label>
                  <Input
                    id="issue"
                    type="date"
                    value={issueDate}
                    onChange={(e) => {
                      setIssueDate(e.target.value);
                      if (needsExpiry && !expiryDate && e.target.value && item.validityMonths) {
                        setExpiryDate(addMonths(e.target.value, item.validityMonths));
                      }
                    }}
                    className="mt-1 h-9"
                  />
                </div>
                {needsExpiry && (
                  <div>
                    <Label htmlFor="expiry" className="text-[12px]">
                      Expiry date
                    </Label>
                    <Input
                      id="expiry"
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="mt-1 h-9"
                    />
                  </div>
                )}
              </div>
              {needsExpiry && item.validityMonths && (
                <p className="text-[11px] text-muted-foreground">
                  Expiry is suggested from the {item.validityMonths}-month validity. Change it to
                  match the document.
                </p>
              )}
              <div className="flex justify-end">
                <Button
                  size="sm"
                  onClick={() => void submitUpload()}
                  disabled={!canSubmitUpload || sending}
                >
                  <UploadCloud className="mr-1.5 h-3.5 w-3.5" /> {sending ? "Uploading…" : "Upload"}
                </Button>
              </div>
            </div>
          </section>
        )}

        {/* versions */}
        <section className="mt-5 space-y-2 pb-6">
          <h3 className="text-[13px] font-semibold">Versions</h3>
          {v.versions.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">No documents uploaded yet.</p>
          ) : (
            <ol className="space-y-2">
              {v.versions.map((d) => (
                <li
                  key={d.id}
                  className={cn(
                    "rounded-xl border border-border/60 p-3 text-[12px]",
                    d.withdrawn && "bg-muted/40",
                    v.effective?.id === d.id && "border-success/50",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num font-semibold">v{d.version}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium">
                      {docTypeLabel(d.docType)}
                    </span>
                    <ReviewBadge d={d} />
                    {v.effective?.id === d.id && (
                      <span className="text-[10.5px] font-semibold text-success">In force</span>
                    )}
                  </div>
                  <div
                    className={cn(
                      "mt-1.5 flex items-center gap-1.5 font-medium",
                      d.withdrawn && "line-through",
                    )}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    {d.hasFile ? (
                      <FileLink
                        path={`/compliance-documents/${d.id}/download`}
                        name={d.fileName}
                        className="min-w-0"
                      />
                    ) : (
                      <span className="truncate">{d.fileName}</span>
                    )}
                    <span className="shrink-0 text-muted-foreground">{d.fileSize}</span>
                  </div>
                  <div className="mt-1 text-muted-foreground">
                    Ref {d.refNo} · issued {fmtDate(d.issueDate)}
                    {d.expiryDate ? ` · expires ${fmtDate(d.expiryDate)}` : ""}
                  </div>
                  <div className="text-muted-foreground">
                    Uploaded by {d.uploadedByName || personName(d.uploadedBy)} on{" "}
                    {fmtDate(d.uploadedAt)}
                    {d.reviewedBy &&
                      (d.reviewedBy === d.uploadedBy && d.reviewStatus === "verified"
                        ? " · accepted by the uploader"
                        : ` · reviewed by ${personName(d.reviewedBy)}`)}
                  </div>
                  {d.reviewNote && d.reviewStatus === "rejected" && (
                    <div className="mt-1 text-destructive">Rejected: {d.reviewNote}</div>
                  )}
                  {d.withdrawn && (
                    <div className="mt-1 text-muted-foreground">
                      Withdrawn by {personName(d.withdrawn.by)} on {fmtDate(d.withdrawn.on)}:{" "}
                      {d.withdrawn.reason}
                    </div>
                  )}
                  {!d.withdrawn && d.reviewStatus === "pending" && actor.canVerify && (
                    <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                      {d.uploadedBy === actor.id && !actor.canReviewOwn
                        ? "You uploaded this — someone else must review and accept it."
                        : d.checkedAt
                          ? `Reviewed by ${d.checkedByName || personName(d.checkedBy ?? "")} on ${fmtDate(d.checkedAt)}. Accept or reject it.`
                          : "Open and check the file, then mark it reviewed to accept or reject it."}
                    </p>
                  )}
                  {!d.withdrawn && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {d.reviewStatus === "pending" && actor.canVerify && !d.checkedAt && (
                        <Button
                          size="sm"
                          className="h-7"
                          disabled={d.uploadedBy === actor.id && !actor.canReviewOwn}
                          onClick={() =>
                            sites
                              .markDocumentReviewed(d.id, actor.id)
                              .then(() =>
                                toast.success("Marked reviewed", {
                                  description: "You can now accept or reject it.",
                                }),
                              )
                              .catch(() => {})
                          }
                        >
                          <Check className="mr-1 h-3.5 w-3.5" /> Mark reviewed
                        </Button>
                      )}
                      {d.reviewStatus === "pending" && actor.canVerify && d.checkedAt && (
                        <>
                          <Button
                            size="sm"
                            className="h-7"
                            disabled={d.uploadedBy === actor.id && !actor.canReviewOwn}
                            onClick={() =>
                              sites
                                .verifyDocument(d.id, actor.id)
                                .then(() =>
                                  toast.success("Accepted", {
                                    description: `Version ${d.version} is now in force.`,
                                  }),
                                )
                                .catch(() => {})
                            }
                          >
                            <Check className="mr-1 h-3.5 w-3.5" /> Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7"
                            onClick={() => setAsk({ kind: "reject", docId: d.id })}
                          >
                            <X className="mr-1 h-3.5 w-3.5" /> Reject
                          </Button>
                        </>
                      )}
                      {d.reviewStatus !== "verified" && actor.canUpload && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-destructive"
                          onClick={() => del(d)}
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                        </Button>
                      )}
                      {d.reviewStatus === "verified" && actor.canVerify && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-muted-foreground"
                          onClick={() => setAsk({ kind: "withdraw", docId: d.id })}
                        >
                          <Ban className="mr-1 h-3.5 w-3.5" /> Withdraw
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {v.versions.some((d) => d.reviewStatus === "pending") && !actor.canVerify && (
            <p className="text-[11.5px] text-muted-foreground">
              An approver verifies this from <strong>Sites &amp; Legal → Review queue</strong>. For
              testing, set Masters → Acting role → Approver first; Mark reviewed then appears here.
            </p>
          )}
        </section>
      </SheetContent>
    </Sheet>
  );
}

function ReviewBadge({ d }: { d: ComplianceDocument }) {
  if (d.withdrawn)
    return <span className="text-[10.5px] font-semibold text-muted-foreground">Withdrawn</span>;
  const map = {
    pending: { label: "Awaiting verification", cls: "text-primary" },
    verified: { label: "Verified", cls: "text-success" },
    rejected: { label: "Rejected", cls: "text-destructive" },
  } as const;
  const m =
    d.reviewStatus === "pending" && d.checkedAt
      ? { label: "Reviewed — awaiting decision", cls: "text-primary" }
      : map[d.reviewStatus];
  return <span className={cn("text-[10.5px] font-semibold", m.cls)}>{m.label}</span>;
}
