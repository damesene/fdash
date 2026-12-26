import type { ErrorBody, TabLuggage } from "@fdash-app/contracts";
import {
  activeTab,
  type DetachedTabWindow,
  INITIAL_QUESTION_STATE,
  type Platform,
  type QuestionState,
  TabJobs,
  tabForWindow,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../core-client-context.tsx";
import { useFolderPicker } from "../folder-picker/use-folder-picker.ts";
import { useFrameDesk } from "../frames/use-frame-desk.ts";
import { useJobCorner } from "../jobs/use-job-corner.ts";
import type { LayoutState } from "../layout/use-layout.ts";
import { useMountsInUse } from "../mounts/use-mounts-in-use.ts";
import { usePageTasks } from "../plugins/use-page-tasks.ts";
import { usePlanAnswered } from "../plugins/use-plan-answered.ts";
import { usePluginOutcomes } from "../plugins/use-plugin-outcomes.ts";
import { useShellData } from "../shell/use-shell-data.ts";
import { useStatusMessages } from "../shell/use-status-messages.ts";
import { useWorkspace, type WorkspaceStore } from "../workspace/workspace-store.ts";
import { useDetachedJobs } from "./use-detached-jobs.ts";
import { useDetachedScreen } from "./use-detached-screen.ts";
import { useQuestionAsked } from "./use-question-asked.ts";
import { useTabCarrier } from "./use-tab-carrier.ts";

export interface DetachedTabDeps {
  /** The way to the app's window, which owns the tab. */
  readonly owner: DetachedTabWindow;
  /** A workspace with the one tab. */
  readonly store: WorkspaceStore;
  /** What came with the tab besides its data. */
  readonly luggage: TabLuggage;
  readonly platform: Platform;
  /** The input, and what this device keeps of its windows. */
  readonly shape: LayoutState;
}

/**
 * What a window with one tab has of the shell (ADR-0038, amendment of 2026-12-26): the plugin's dialogs, the jobs of the tab with
 * their questions, a folder picker and messages. The panels, the menus and the settings stay in the app's window.
 */
export function useDetachedTab({ owner, store, luggage, platform, shape }: DetachedTabDeps) {
  const { t } = useTranslation();
  const workspace = useWorkspace(store);
  const tab = activeTab(workspace);
  const data = useShellData(platform);
  const status = useStatusMessages(platform.now);
  const { post } = status;
  const picker = useFolderPicker();
  const { desk, isAttended } = useFrameDesk(store);
  const [questions, setQuestions] = useState<QuestionState>(INITIAL_QUESTION_STATE);
  const [tabJobs] = useState(() => new TabJobs(tab.id));
  useMountsInUse(store, useCoreClient());

  /** For what needs the panels: the user is told what to do, and the plugin that it was not done. */
  const noPanels = useCallback((): ErrorBody => {
    const message = t("viewers.needsMainWindow");
    post(message);
    return { code: "UNSUPPORTED", message };
  }, [t, post]);
  const outcomes = usePluginOutcomes({
    t,
    setNotice: post,
    openFolder: noPanels,
    pointer: shape.input,
    onJobStarted: useCallback((jobId, taskId) => tabJobs.jobStarted(jobId, taskId), [tabJobs]),
  });
  const jobs = useDetachedJobs(tabJobs, data);
  const corner = useJobCorner(jobs, data.jobsLoaded, platform.now);
  const tasks = usePageTasks({
    tabJobs,
    jobs: data.knownJobs,
    workspace,
    isAttended,
    plugins: outcomes,
    dismissCard: corner.dismiss,
    onPlanWaits: (planId) => screens.open.planChanged(planId, "waiting"),
  });
  const screens = useDetachedScreen({
    store,
    platform,
    shape,
    jobs: data.knownJobs,
    preview: outcomes.preview,
    openDialogs: outcomes.openDialogs,
    isAttended,
    startTask: tasks.start,
    picker,
    noPanels,
    post,
    close: () => owner.close(),
  });
  usePlanAnswered({ t, jobs: data.knownJobs, plugins: outcomes, post });
  const { openDialogs } = outcomes;
  const carrier = useTabCarrier({ open: screens.open, tabJobs, openDialogs, desk });
  // Before anything of the tab is drawn or opened.
  useState(() => carrier.receive(tab.id, luggage));

  useEffect(() => {
    owner.shown();
    return store.subscribe(() => owner.changed(tabForWindow(activeTab(store.getState()))));
  }, [owner, store]);
  useEffect(() => {
    const tell = () => owner.jobs(tabJobs.ofTab(tab.id));
    tell();
    return tabJobs.subscribe(tell);
  }, [owner, tabJobs, tab.id]);

  const isPacking = useRef(false);
  const attach = useCallback(async () => {
    if (isPacking.current) return;
    isPacking.current = true;
    const { id } = activeTab(store.getState());
    const packed = await carrier.pack(id);
    isPacking.current = false;
    if (packed === undefined) post(t("viewers.attachBusy"), "error");
    else owner.attach(tabForWindow(activeTab(store.getState())), packed);
  }, [carrier, owner, store, post, t]);

  return {
    t,
    workspace,
    tab,
    data,
    status,
    picker,
    desk,
    isAttended,
    questions,
    setQuestions,
    noPanels,
    outcomes,
    jobs,
    corner,
    startTask: tasks.start,
    questionAsked: useQuestionAsked(openDialogs, tabJobs),
    screens,
    attach,
    /** The app's window did not take the tab back. */
    stay: useCallback(() => carrier.stay(tab.id), [carrier, tab.id]),
  };
}
