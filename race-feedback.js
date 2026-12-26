"use strict";

function createRaceFeedback() {
  const byId = id => document.getElementById(id);
  const panel = byId("feedback");
  const form = byId("feedback-form");
  const kind = byId("feedback-kind");
  const message = byId("feedback-message");
  const status = byId("feedback-status");
  const shareButton = byId("feedback-share");
  const saveButton = form.querySelector('[type="submit"]');
  const back = byId("feedback-back");
  const newButton = byId("feedback-new");
  const savedSection = byId("saved-feedback");
  const savedList = byId("saved-feedback-list");
  const topics = {bug:"Bug report", comment:"Comment", suggestion:"Suggestion"};
  const nativeFeedback = window.webkit?.messageHandlers?.raceFeedback;
  const deviceKey = "neon-dome-feedback";
  let completedRace, run, currentId, draft, busy = false;

  function notify(text, error = false) {
    status.textContent = text;
    status.toggleAttribute("data-error",error);
  }

  function syncHint() {
    byId("feedback-hint").textContent = kind.value === "bug"
      ? "Include the gate or location, what you did, and what happened."
      : "Tell us what worked or what you’d like to see changed.";
  }

  function lines(details) {
    return [
      "Dome Air Race · "+details.aircraft+" · "+details.laps+
        (details.laps === 1 ? " lap" : " laps")+" · Assist "+(details.assist ? "On" : "Off"),
      "Finish "+details.finish+" · Wall contacts "+details.contacts+
        " · Missed checkpoints "+details.misses+" · Alternate gates "+details.alternateGates
    ];
  }

  function renderContext() {
    const reportContext = byId("feedback-context");
    reportContext.textContent = lines(run).join("\n");
  }

  function loadReport(report) {
    if (busy) return;
    const edited = currentId !== report.id || message.value.trim() !== report.message || kind.value !== report.kind;
    if (message.value.trim() && edited) {
      notify("Save your edited feedback before opening another report.",true);
      return;
    }
    edit(report.context,report);
    notify("Saved report opened.");
  }

  function populateSaved(reports) {
    savedList.replaceChildren();
    for (const report of reports) {
      const button = document.createElement("button");
      button.type = "button";
      const snippet = report.message.trim().replace(/\s+/g," ");
      button.textContent = topics[report.kind]+" · "+snippet.slice(0,42)+(snippet.length>42 ? "…" : "");
      button.onclick = () => loadReport(report);
      const row = document.createElement("li");
      row.append(button);
      savedList.append(row);
    }
    savedSection.hidden = reports.length === 0;
  }

  function setBusy(value) {
    busy = value;
    saveButton.disabled = value;
    shareButton.disabled = value;
    back.disabled = value;
    newButton.disabled = value;
    kind.disabled = value;
    message.readOnly = value;
  }

  async function readReports() {
    const raw = nativeFeedback
      ? await nativeFeedback.postMessage({action:"load"})
      : localStorage.getItem(deviceKey);
    const stored = raw == null ? [] : JSON.parse(raw);
    if (!Array.isArray(stored) || stored.some(report => !report || !report.context ||
        !Object.hasOwn(topics,report.kind) || typeof report.message !== "string" ||
        typeof report.id !== "string")) throw new Error("Invalid reports");
    return stored;
  }

  function edit(context,values = {}) {
    run = context;
    currentId = values.id;
    kind.value = values.kind ?? "bug";
    message.value = values.message ?? "";
    byId("feedback-details").open = false;
    renderContext();
    syncHint();
    notify("");
  }

  async function open(context) {
    completedRace = context;
    if (draft?.raceFinishedAt === context.raceFinishedAt) edit(draft.context,draft);
    else edit(context);
    populateSaved([]);
    byId("feedback-title").focus();
    setBusy(true);
    try {
      populateSaved(await readReports());
    } catch {
      notify("Saved reports couldn’t be loaded. You can still share new feedback.",true);
    } finally {
      setBusy(false);
    }
  }

  function reportFromForm() {
    const feedback = message.value.trim();
    if (!feedback) {
      notify("Enter your feedback first.",true);
      message.focus();
      return null;
    }
    if (feedback.length > 2000) {
      notify("Keep feedback to 2,000 characters or fewer.",true);
      message.focus();
      return null;
    }
    return {kind:kind.value, message:feedback, context:run};
  }

  async function save() {
    if (busy) return;
    const values = reportFromForm();
    if (!values) return;
    setBusy(true);
    try {
      const report = {
        ...values,
        id:currentId ?? globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)+"-"+Math.random().toString(36).slice(2),
        savedAt:new Date().toISOString()
      };
      const existing = await readReports();
      const next = [report,...existing.filter(entry => entry.id !== report.id)].slice(0,20);
      const raw = JSON.stringify(next);
      if (nativeFeedback) {
        const stored = await nativeFeedback.postMessage({action:"save",reports:raw});
        if (stored !== true) throw new Error("Could not save");
      } else localStorage.setItem(deviceKey,raw);
      currentId = report.id;
      populateSaved(next);
      notify("Saved on this device.");
    } catch {
      notify("Couldn’t save on this device. You can still share the report.",true);
    } finally {
      setBusy(false);
    }
  }

  function formattedReport(report) {
    const build = document.querySelector('meta[name="neon-version"]').content;
    return [
      "Neon SKYES "+build+" | "+topics[report.kind],
      "",
      report.message,
      "",
      ...lines(report.context),
      "Race ended "+report.context.raceFinishedAt
    ].join("\n");
  }

  async function share() {
    if (busy) return;
    const report = reportFromForm();
    if (!report) return;
    const text = formattedReport(report);
    setBusy(true);
    try {
      if (nativeFeedback) {
        const shared = await nativeFeedback.postMessage({action:"share",text});
        notify(shared ? "Report shared." : "Sharing canceled.");
      } else if (typeof navigator.share === "function") {
        await navigator.share({title:"Neon SKYES feedback",text});
        notify("Report shared.");
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        notify("Report copied. Paste it into a message to share.");
      } else {
        const link = document.createElement("a");
        const url = URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
        link.href = url;
        link.download = "Neon-SKYES-feedback.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url),1000);
        notify("Report exported as a text file.");
      }
    } catch (error) {
      if (error.name === "AbortError") notify("Sharing canceled.");
      else notify("Couldn’t share the report. Save it on this device to try again later.",true);
    } finally {
      setBusy(false);
    }
  }

  const page = { open, onBack: () => {} };
  kind.onchange = syncHint;
  message.addEventListener("input",() => notify(""));
  form.onsubmit = event => { event.preventDefault(); save(); };
  shareButton.onclick = share;
  back.onclick = () => {
    draft = {
      raceFinishedAt:completedRace.raceFinishedAt,
      context:run, id:currentId, kind:kind.value, message:message.value
    };
    page.onBack();
  };
  newButton.onclick = () => {
    if (currentId == null && message.value.trim()) {
      notify("You’re already writing a new report.");
      message.focus();
      return;
    }
    edit(completedRace);
    byId("feedback-title").focus();
  };

  if (!nativeFeedback && typeof navigator.share !== "function")
    shareButton.textContent = navigator.clipboard ? "Copy Report" : "Export Report";

  function resize() {
    const viewport = window.visualViewport;
    if (viewport && viewport.height < window.innerHeight-40)
      panel.style.setProperty("--feedback-viewport",viewport.height+"px");
    else panel.style.removeProperty("--feedback-viewport");
  }
  window.visualViewport?.addEventListener("resize",resize);

  return page;
}

