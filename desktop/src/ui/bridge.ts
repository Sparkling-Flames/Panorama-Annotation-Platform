declare global {
  interface Window {
    pano: {
      request: (
        action: string,
        data?: unknown,
      ) => Promise<{ ok: boolean; value?: unknown; error?: string }>;
      dirty: (value: boolean) => void;
    };
  }
}
export async function request<T>(action: string, data?: unknown): Promise<T> {
  const response = await window.pano.request(action, data);
  if (!response.ok) throw Error(response.error || "操作未完成 / Operation failed");
  return response.value as T;
}

export function media(id: string) {
  return "pano://studio/media/" + encodeURIComponent(id);
}

export function thumbnail(id: string) {
  return "pano://studio/thumb/" + encodeURIComponent(id);
}
