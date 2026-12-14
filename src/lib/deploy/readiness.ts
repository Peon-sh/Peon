/**
 * Post-deploy readiness: wait for Docker health (or a stable
 * running state when no healthcheck is configured) before marking success.
 */

export type ContainerRuntimeState = {
  /** Docker State.Status: running | restarting | exited | … */
  status: string;
  /** Docker State.Health.Status, or null when the container has no healthcheck. */
  health: string | null;
  exitCode: number;
  /** Docker RestartCount: how many times Docker has restarted the container. */
  restartCount?: number;
};

export type ReadinessVerdict = 'ready' | 'pending' | 'failed';

export type ReadinessWaitOptions = {
  mode: ReadinessMode;
  startPeriodSeconds: number;
  intervalSeconds: number;
  retries: number;
};

export function parseContainerInspectLine(line: string): ContainerRuntimeState {
  const [status = '', healthRaw = 'none', exitRaw = '0', restartRaw = '0'] = line
    .trim()
    .replace(/^"|"$/g, '')
    .split('|');
  const health =
    !healthRaw || healthRaw === 'none' || healthRaw === '<no value>' || healthRaw === '<nil>'
      ? null
      : healthRaw;
  const exitCode = Number.parseInt(exitRaw, 10);
  const restartCount = Number.parseInt(restartRaw, 10);
  return {
    status: status || 'unknown',
    health,
    exitCode: Number.isFinite(exitCode) ? exitCode : 0,
    restartCount: Number.isFinite(restartCount) ? restartCount : 0,
  };
}

export type ReadinessMode = 'healthcheck' | 'running' | 'docker-health-if-present';

/**
 * How many automatic restarts a compose service may do during its first
 * start before Peon calls it a crash loop. Some images (e.g. Satisfactory)
 * download or set up files on first boot, exit, and come back up healthy.
 */
export const COMPOSE_STARTUP_RESTARTS_ALLOWED = 1;

/**
 * Decide whether the container is ready, still starting, or definitively failed.
 * Health poll: healthy → success, unhealthy → fail,
 * starting → keep waiting; with no healthcheck, a stable `running` state wins
 * and restarting/exited fails (crash loop). Compose services may restart
 * once during startup (see COMPOSE_STARTUP_RESTARTS_ALLOWED).
 */
export function interpretReadiness(
  state: ContainerRuntimeState,
  opts: { mode: ReadinessMode },
): ReadinessVerdict {
  const status = state.status.toLowerCase();

  // Compose: Docker is bringing the container back after a first-boot exit.
  // Give it a chance; a second crash (or exited/dead) still fails.
  if (
    opts.mode === 'docker-health-if-present' &&
    status === 'restarting' &&
    (state.restartCount ?? 0) <= COMPOSE_STARTUP_RESTARTS_ALLOWED
  ) {
    return 'pending';
  }

  if (status === 'restarting' || status === 'exited' || status === 'dead' || status === 'removing') {
    return 'failed';
  }
  if (status !== 'running') {
    return 'pending';
  }

  if (opts.mode === 'running') {
    return 'ready';
  }

  const health = state.health?.toLowerCase() ?? null;

  if (opts.mode === 'docker-health-if-present') {
    if (health == null) return 'ready';
    if (health === 'healthy') return 'ready';
    // Template healthchecks are often tuned too tight for slow first boots
    // (e.g. Rocket.Chat: 15×2s, no start_period), so Docker reports
    // `unhealthy` before the app is up and then flips to `healthy`. Keep
    // waiting; the retry window decides. Crashes still fail above.
    return 'pending';
  }

  // mode === 'healthcheck' — Peon-configured healthcheck must report healthy.
  if (health == null) return 'pending';
  if (health === 'healthy') return 'ready';
  if (health === 'unhealthy') return 'failed';
  return 'pending';
}

/** Minimum time Peon waits for a compose service to become ready. */
export const COMPOSE_MIN_READINESS_SECONDS = 300;

export function normalizeReadinessWaitOptions(input: {
  mode: ReadinessMode;
  startPeriodSeconds?: number | null;
  intervalSeconds?: number | null;
  retries?: number | null;
}): ReadinessWaitOptions {
  const usesHealth = input.mode !== 'running';
  const intervalSeconds = Math.max(1, input.intervalSeconds ?? (usesHealth ? 5 : 2));
  let retries = Math.max(1, input.retries ?? (usesHealth ? 10 : 15));
  // Compose (marketplace) services can't tune these in the UI, and many of them
  // (GitLab, Rocket.Chat, game servers…) take minutes to become healthy.
  // Give them a longer window; `unhealthy` still fails immediately.
  if (input.mode === 'docker-health-if-present') {
    retries = Math.max(retries, Math.ceil(COMPOSE_MIN_READINESS_SECONDS / intervalSeconds));
  }
  return {
    mode: input.mode,
    startPeriodSeconds: Math.max(0, input.startPeriodSeconds ?? (usesHealth ? 5 : 3)),
    intervalSeconds,
    retries,
  };
}

/** Format string used with `docker inspect --format=…`. */
export const CONTAINER_INSPECT_FORMAT =
  "{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.State.ExitCode}}|{{.RestartCount}}";

export type WaitForReadinessDeps = {
  inspect: () => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  log: (message: string) => void;
  isCancelled?: () => Promise<boolean>;
};

/**
 * Poll container state until ready, failed, or retries exhausted.
 */
export async function waitForContainerReadiness(
  opts: ReadinessWaitOptions,
  deps: WaitForReadinessDeps,
): Promise<ContainerRuntimeState> {
  const { mode, startPeriodSeconds, intervalSeconds, retries } = opts;

  if (startPeriodSeconds > 0) {
    deps.log(
      mode === 'healthcheck'
        ? `Waiting for the start period (${startPeriodSeconds}s) before starting healthcheck.`
        : `Waiting ${startPeriodSeconds}s for the container to settle…`,
    );
    await deps.sleep(startPeriodSeconds * 1000);
  }

  let last: ContainerRuntimeState = { status: 'unknown', health: null, exitCode: 0 };

  for (let attempt = 1; attempt <= retries; attempt++) {
    if (deps.isCancelled && (await deps.isCancelled())) {
      throw new Error('Deployment cancelled');
    }

    const raw = await deps.inspect();
    last = parseContainerInspectLine(raw);
    const verdict = interpretReadiness(last, { mode });

    const healthLabel = last.health ?? 'none';
    const restartsLabel = last.restartCount ? ` restarts=${last.restartCount}` : '';
    deps.log(
      `Attempt ${attempt} of ${retries} | status=${last.status} health=${healthLabel}${restartsLabel}`,
    );

    if (verdict === 'ready') {
      deps.log(mode === 'healthcheck' ? 'New container is healthy.' : 'Container is ready.');
      return last;
    }
    if (verdict === 'failed') {
      throw new Error(
        mode === 'healthcheck'
          ? `New container is unhealthy (status=${last.status}, health=${healthLabel}, exit=${last.exitCode}).`
          : `Container is not running (status=${last.status}, exit=${last.exitCode}${restartsLabel}).`,
      );
    }

    if (attempt < retries) {
      await deps.sleep(intervalSeconds * 1000);
    }
  }

  throw new Error(
    mode === 'healthcheck'
      ? `Healthcheck did not become healthy after ${retries} attempts (last status=${last.status}, health=${last.health ?? 'none'}).`
      : mode === 'docker-health-if-present' && last.health
        ? `Container did not become healthy after ${retries} attempts (last status=${last.status}, health=${last.health}).`
        : `Container did not become ready after ${retries} attempts (last status=${last.status}).`,
  );
}
