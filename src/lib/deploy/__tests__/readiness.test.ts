import { describe, expect, it, vi } from 'vitest';
import {
  interpretReadiness,
  normalizeReadinessWaitOptions,
  parseContainerInspectLine,
  waitForContainerReadiness,
} from '../readiness';

describe('parseContainerInspectLine', () => {
  it('parses status|health|exit', () => {
    expect(parseContainerInspectLine('running|healthy|0')).toEqual({
      status: 'running',
      health: 'healthy',
      exitCode: 0,
      restartCount: 0,
    });
  });

  it('parses the restart count when present', () => {
    expect(parseContainerInspectLine('restarting|starting|8|1').restartCount).toBe(1);
  });

  it('treats none as no healthcheck', () => {
    expect(parseContainerInspectLine('running|none|0').health).toBeNull();
  });
});

describe('interpretReadiness', () => {
  it('fails on restarting/exited', () => {
    expect(
      interpretReadiness({ status: 'restarting', health: null, exitCode: 1 }, { mode: 'running' }),
    ).toBe('failed');
    expect(
      interpretReadiness({ status: 'exited', health: null, exitCode: 1 }, { mode: 'healthcheck' }),
    ).toBe('failed');
  });

  it('running mode treats running as ready', () => {
    expect(
      interpretReadiness({ status: 'running', health: null, exitCode: 0 }, { mode: 'running' }),
    ).toBe('ready');
  });

  it('healthcheck mode requires healthy and stays pending without health yet', () => {
    expect(
      interpretReadiness({ status: 'running', health: null, exitCode: 0 }, { mode: 'healthcheck' }),
    ).toBe('pending');
    expect(
      interpretReadiness({ status: 'running', health: 'starting', exitCode: 0 }, { mode: 'healthcheck' }),
    ).toBe('pending');
    expect(
      interpretReadiness({ status: 'running', health: 'healthy', exitCode: 0 }, { mode: 'healthcheck' }),
    ).toBe('ready');
    expect(
      interpretReadiness({ status: 'running', health: 'unhealthy', exitCode: 0 }, { mode: 'healthcheck' }),
    ).toBe('failed');
  });

  it('docker-health-if-present honors health only when present', () => {
    expect(
      interpretReadiness(
        { status: 'running', health: null, exitCode: 0 },
        { mode: 'docker-health-if-present' },
      ),
    ).toBe('ready');
    expect(
      interpretReadiness(
        { status: 'running', health: 'unhealthy', exitCode: 0 },
        { mode: 'docker-health-if-present' },
      ),
    ).toBe('pending');
    expect(
      interpretReadiness(
        { status: 'restarting', health: 'unhealthy', exitCode: 1, restartCount: 2 },
        { mode: 'docker-health-if-present' },
      ),
    ).toBe('failed');
  });

  it('compose: allows one restart during startup, fails on more', () => {
    const mode = 'docker-health-if-present' as const;
    expect(
      interpretReadiness({ status: 'restarting', health: 'starting', exitCode: 8, restartCount: 0 }, { mode }),
    ).toBe('pending');
    expect(
      interpretReadiness({ status: 'restarting', health: 'starting', exitCode: 8, restartCount: 1 }, { mode }),
    ).toBe('pending');
    expect(
      interpretReadiness({ status: 'restarting', health: 'starting', exitCode: 8, restartCount: 2 }, { mode }),
    ).toBe('failed');
    expect(
      interpretReadiness({ status: 'exited', health: null, exitCode: 8, restartCount: 0 }, { mode }),
    ).toBe('failed');
  });

  it('non-compose modes still fail on the first restart', () => {
    for (const mode of ['running', 'healthcheck'] as const) {
      expect(
        interpretReadiness({ status: 'restarting', health: null, exitCode: 8, restartCount: 0 }, { mode }),
      ).toBe('failed');
    }
  });

  it('compose: restart once then healthy succeeds (Satisfactory first boot)', async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce('running|starting|0|0')
      .mockResolvedValueOnce('restarting|starting|8|0')
      .mockResolvedValueOnce('running|starting|0|1')
      .mockResolvedValueOnce('running|healthy|0|1');
    const state = await waitForContainerReadiness(
      { mode: 'docker-health-if-present', startPeriodSeconds: 0, intervalSeconds: 1, retries: 10 },
      { inspect, sleep: async () => {}, log: () => {} },
    );
    expect(state.health).toBe('healthy');
    expect(inspect).toHaveBeenCalledTimes(4);
  });

  it('compose: crash loop still fails', async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce('restarting|starting|8|0')
      .mockResolvedValueOnce('running|starting|0|1')
      .mockResolvedValueOnce('restarting|starting|8|2');
    await expect(
      waitForContainerReadiness(
        { mode: 'docker-health-if-present', startPeriodSeconds: 0, intervalSeconds: 1, retries: 10 },
        { inspect, sleep: async () => {}, log: () => {} },
      ),
    ).rejects.toThrow(/not running.*restarts=2/);
  });

  it('compose: unhealthy then healthy succeeds (slow first boot)', async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce('running|starting|0')
      .mockResolvedValueOnce('running|unhealthy|0')
      .mockResolvedValueOnce('running|healthy|0');
    const state = await waitForContainerReadiness(
      { mode: 'docker-health-if-present', startPeriodSeconds: 0, intervalSeconds: 1, retries: 5 },
      { inspect, sleep: async () => {}, log: () => {} },
    );
    expect(state.health).toBe('healthy');
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it('compose: still unhealthy at the end fails with health in the message', async () => {
    const inspect = vi.fn().mockResolvedValue('running|unhealthy|0');
    await expect(
      waitForContainerReadiness(
        { mode: 'docker-health-if-present', startPeriodSeconds: 0, intervalSeconds: 1, retries: 3 },
        { inspect, sleep: async () => {}, log: () => {} },
      ),
    ).rejects.toThrow(/did not become healthy.*health=unhealthy/);
  });
});

describe('normalizeReadinessWaitOptions', () => {
  it('gives compose services at least 5 minutes (interval × retries)', () => {
    const opts = normalizeReadinessWaitOptions({
      mode: 'docker-health-if-present',
      startPeriodSeconds: 5,
      intervalSeconds: 5,
      retries: 10,
    });
    expect(opts.intervalSeconds * opts.retries).toBeGreaterThanOrEqual(300);
    expect(opts.retries).toBe(60);
  });

  it('keeps a compose wait that is already longer', () => {
    const opts = normalizeReadinessWaitOptions({
      mode: 'docker-health-if-present',
      intervalSeconds: 10,
      retries: 100,
    });
    expect(opts.retries).toBe(100);
  });

  it('does not change non-compose services', () => {
    const opts = normalizeReadinessWaitOptions({
      mode: 'healthcheck',
      startPeriodSeconds: 5,
      intervalSeconds: 5,
      retries: 10,
    });
    expect(opts.retries).toBe(10);
  });
});

describe('waitForContainerReadiness', () => {
  it('returns once healthy after start period', async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce('running|starting|0')
      .mockResolvedValueOnce('running|healthy|0');
    const sleep = vi.fn().mockResolvedValue(undefined);
    const log = vi.fn();

    await waitForContainerReadiness(
      normalizeReadinessWaitOptions({
        mode: 'healthcheck',
        startPeriodSeconds: 1,
        intervalSeconds: 1,
        retries: 5,
      }),
      { inspect, sleep, log },
    );

    expect(sleep).toHaveBeenCalledWith(1000);
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('New container is healthy'));
  });

  it('throws when container becomes unhealthy', async () => {
    const inspect = vi.fn().mockResolvedValue('running|unhealthy|0');
    await expect(
      waitForContainerReadiness(
        normalizeReadinessWaitOptions({
          mode: 'healthcheck',
          startPeriodSeconds: 0,
          intervalSeconds: 1,
          retries: 3,
        }),
        { inspect, sleep: async () => {}, log: () => {} },
      ),
    ).rejects.toThrow(/unhealthy/i);
  });

  it('throws on crash-loop in running mode', async () => {
    const inspect = vi.fn().mockResolvedValue('restarting|none|1');
    await expect(
      waitForContainerReadiness(
        normalizeReadinessWaitOptions({
          mode: 'running',
          startPeriodSeconds: 0,
          intervalSeconds: 1,
          retries: 3,
        }),
        { inspect, sleep: async () => {}, log: () => {} },
      ),
    ).rejects.toThrow(/not running/i);
  });
});
