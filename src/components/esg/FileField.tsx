import { useRef, useState } from "react";
import { Download, FileText, Loader2, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtBytes, openFile, uploadFile, type UploadedFile } from "@/lib/esg-files";

/**
 * Choose a file → it uploads straight away → shows name and size.
 * The parent keeps the UploadedFile and sends its key with the record.
 */
export function FileField({
  id,
  value,
  onChange,
  accept,
  label = "Attach file",
  disabled,
}: {
  id?: string;
  value: UploadedFile | null;
  onChange: (f: UploadedFile | null) => void;
  accept?: string;
  label?: string;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(file.name);
    try {
      onChange(await uploadFile(file));
    } catch (e) {
      toast.error("Upload failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div>
      <input
        ref={input}
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => void pick(e.target.files?.[0])}
        disabled={disabled || !!busy}
      />
      {busy ? (
        <div className="flex h-8 items-center gap-2 rounded-md border border-border/70 px-2.5 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading {busy}…
        </div>
      ) : value ? (
        <div className="flex h-8 items-center gap-2 rounded-md border border-success/40 bg-success/5 px-2.5 text-[12.5px]">
          <FileText className="h-3.5 w-3.5 shrink-0 text-success" />
          <span className="min-w-0 flex-1 truncate">{value.fileName}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{fmtBytes(value.size)}</span>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="Remove file"
            disabled={disabled}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 w-full justify-start text-[12.5px] font-normal text-muted-foreground"
          onClick={() => input.current?.click()}
          disabled={disabled}
        >
          <Paperclip className="mr-1.5 h-3.5 w-3.5" /> {label}
        </Button>
      )}
    </div>
  );
}

/** "Download" link for a record's stored file. */
export function FileLink({
  path,
  name,
  className,
}: {
  path: string;
  name?: string | null;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        setBusy(true);
        try {
          await openFile(path);
        } catch (e) {
          toast.error("Could not open the file", {
            description: e instanceof Error ? e.message : String(e),
          });
        } finally {
          setBusy(false);
        }
      }}
      className={cn(
        "inline-flex max-w-full items-center gap-1 text-primary hover:underline disabled:opacity-60",
        className,
      )}
      disabled={busy}
      title="Open the file"
    >
      {busy ? (
        <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
      ) : (
        <Download className="h-3 w-3 shrink-0" />
      )}
      <span className="truncate">{name ?? "Download"}</span>
    </button>
  );
}
