import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorText } from "../lib/api";
import type { ScenesResponse, SceneDraft, ScheduleEntry } from "../lib/types";
import { OPS_KEY } from "./useOps";

export const SCENES_KEY = ["scenes"] as const;

/** GET /api/v1/scenes — library + schedule + incident scene + active. */
export function useScenes() {
  return useQuery({ queryKey: SCENES_KEY, queryFn: () => api.scenes(), refetchInterval: 10_000 });
}


function useScenesMutation<V>(
  fn: (v: V) => Promise<ScenesResponse>,
  ok: (v: V, data: ScenesResponse) => string,
  fail: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data, v) => {
      qc.setQueryData(SCENES_KEY, data);
      qc.invalidateQueries({ queryKey: OPS_KEY });
      toast.success(ok(v, data));
    },
    onError: (e) => toast.error(fail, { description: errorText(e) }),
  });
}

export function useSceneActions() {
  const save = useScenesMutation(
    (b: SceneDraft & { name: string }) => api.scenesSave(b),
    (b, data) => (data.active?.name === b.name ? `Cena “${b.name}” salva — já está no painel` : `Cena “${b.name}” salva`),
    "Não consegui salvar a cena",
  );
  const remove = useScenesMutation(
    (name: string) => api.scenesDelete(name),
    (name) => `Cena “${name}” excluída — os horários dela saíram da agenda`,
    "Não consegui excluir a cena",
  );
  const schedule = useScenesMutation(
    (b: { entries: ScheduleEntry[]; incident_scene: string | null }) => api.schedule(b),
    () => "Agenda salva",
    "Não consegui salvar a agenda",
  );
  return { save, remove, schedule };
}
