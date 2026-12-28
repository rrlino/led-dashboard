import { useRef, useState } from "react";
import { useSend } from "../hooks/useSend";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { PageHeader, btnPrimary } from "./ops/ui";

export function Images() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [brightness, setBrightness] = useState(70);

  const { data, isLoading } = useQuery({
    queryKey: ["images"],
    queryFn: () => api.images(),
  });

  const sendMutation = useSend((filename: string) => api.image({ file: filename, brightness }), { ok: (f) => `Imagem enviada: ${f}` });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api.imageUpload(form);
    },
    onSuccess: async (resp) => {
      toast.success(`Imagem salva na galeria: ${resp.filename}`, {
        description: `${(resp.size / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} KB`,
      });
      await qc.invalidateQueries({ queryKey: ["images"] });
    },
    onError: () => toast.error("Não consegui subir a imagem — sem conexão com o painel"),
  });

  const onPickFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((f) => uploadMutation.mutate(f));
  };

  const images = data?.images ?? [];

  return (
    <div>
      <PageHeader
        title="Imagens"
        subtitle="Suba PNG, JPG ou GIF e toque numa imagem para mostrar no painel."
        actions={
          <span className="t-meta">
            {images.length} {images.length === 1 ? "imagem" : "imagens"}
          </span>
        }
      />
      <section
        className="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4 sm:p-5"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onPickFiles(e.dataTransfer.files);
        }}
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploadMutation.isPending}
            className={`${btnPrimary} min-h-[40px]`}
            title="Escolher arquivos para subir à galeria (ou arraste para cá)"
          >
            {uploadMutation.isPending ? "Subindo…" : "Subir imagem"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              onPickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <label className="flex items-center gap-2">
            <span className="t-field">Brilho</span>
            <input
              type="range"
              min={10}
              max={255}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="w-32 accent-brand"
            />
            <span className="w-8 font-mono text-meta text-ink">{brightness}</span>
          </label>
          <span className="t-meta hidden sm:inline">arraste arquivos para cá</span>
        </div>

        {isLoading ? (
          <div className="t-meta">Carregando…</div>
        ) : images.length === 0 ? (
          <div className="rounded-lg border border-dashed border-edge px-3 py-8 text-center text-body text-muted">
            Nenhuma imagem ainda — suba uma para começar.
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
            {images.map((name) => (
              <button
                key={name}
                type="button"
                title={`Enviar ${name} ao painel`}
                aria-label={`Enviar ${name} ao painel`}
                onClick={() => sendMutation.send(name)}
                className="group relative aspect-square overflow-hidden rounded-md border border-edge bg-black transition hover:border-brand"
              >
                <img src={api.imageUrl(name)} alt="" className="pixelated h-full w-full object-cover" loading="lazy" />
                <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-meta font-medium text-brand opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                  enviar →
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
