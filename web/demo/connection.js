// GitHub Pages serves recorded evidence. Computation runs on the team's published demo endpoint.
(() => {
  const send = window.fetch.bind(window);
  const directory = new URL("./", document.baseURI);
  const api = new URL("api/v1/", directory);
  const files = new Map();
  let endpoint;
  function archivedFile(name) {
    if (!files.has(name)) {
      const pending = send(new URL("sources/" + name, directory)).then(response => {
        if (!response.ok) throw Error("Archived resource unavailable");
        return response.json();
      }).catch(error => { files.delete(name); throw error; });
      files.set(name, pending);
    }
    return files.get(name);
  }
  async function archived(suffix, signal) {
    const match = /^articles\/([^/]+)(\/references)?$/.exec(suffix);
    if (!match) return;
    const id = decodeURIComponent(match[1]);
    const index = await archivedFile("recorded-index.json");
    const name = index.files[id];
    if (typeof name !== "string" || !/^archive-[A-Za-z0-9_-]+\.json$/.test(name)) return;
    const group = await archivedFile(name);
    signal.throwIfAborted();
    const value = group[id]?.[match[2] ? "references" : "article"];
    if (value?.doc_id === id) return Response.json(value);
  }
  function remote() {
    if (!endpoint) endpoint = send(new URL("connection.json", directory), {cache: "no-store"})
      .then(response => response.json()).then(config => {
        const url = new URL(config.origin);
        if (url.protocol !== "https:" || !url.hostname.endsWith(".trycloudflare.com")) throw Error("Invalid host");
        return url.origin;
      }).catch(error => { endpoint = undefined; throw error; });
    return endpoint;
  }
  function unavailable() {
    return Response.json({error: {code: "demo_offline", message: "Ноутбук команды временно недоступен. Сохранённые примеры доступны."}}, {status: 503});
  }
  window.fetch = async (resource, options) => {
    const url = new URL(resource instanceof Request ? resource.url : resource, directory);
    if (url.origin !== api.origin || !url.pathname.startsWith(api.pathname)) return send(resource, options);
    const request = new Request(resource instanceof Request ? resource : url, options);
    const suffix = url.pathname.slice(api.pathname.length);
    if (request.method === "GET") {
      try {
        const saved = await archived(suffix, request.signal);
        if (saved) return saved;
      } catch (error) { if (request.signal.aborted) throw error; }
    }
    try {
      const origin = await remote();
      const headers = new Headers({Accept: "application/json"});
      if (request.headers.has("Content-Type")) headers.set("Content-Type", request.headers.get("Content-Type"));
      const transfer = {signal: request.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"};
      let response = await send(origin + "/api/v1/" + suffix + url.search, {
        ...transfer, method: request.method, headers,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.blob()
      });
      if (response.status !== 202) {
        if (response.status >= 500) endpoint = undefined;
        return response;
      }
      const {job} = await response.json();
      if (!/^\/jobs\/[a-zA-Z0-9_-]{27}$/.test(job)) return unavailable();
      // A tunnel can reconnect while the accepted job keeps running on the laptop.
      // Retry reads of that job only. Reposting the question would start a second inference.
      const deadline = Date.now() + 1_000_000;
      let disconnectedAt;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, disconnectedAt ? 3000 : 2000));
        request.signal.throwIfAborted();
        try {
          response = await send(origin + job, transfer);
          const transient = [502, 504, 520, 521, 522, 523, 524, 525, 526, 530].includes(response.status)
            || (response.status === 503 && !response.headers.get("content-type")?.includes("application/json"));
          if (!transient) {
            disconnectedAt = undefined;
            if (response.status !== 202) return response;
            continue;
          }
        } catch (error) {
          if (request.signal.aborted) throw error;
        }
        disconnectedAt ??= Date.now();
        if (Date.now() - disconnectedAt > 90000) break;
      }
      return unavailable();
    } catch (error) {
      if (request.signal.aborted) throw error;
      endpoint = undefined;
      return unavailable();
    }
  };
})();
