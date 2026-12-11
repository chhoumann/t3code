import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  SandboxAccountId,
  type SandboxAccountConfig,
  SandboxBranchName,
  SandboxRemoteUrl,
  type VcsRef,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  dedupeRemoteBranchesWithLocalMatches,
  repositoryIdentityFromRemotes,
} from "@t3tools/shared/git";
import {
  deriveSandboxRunChoices,
  isWorktreeChangeBlocked,
  resolveSandboxDraftSend,
  resolveSandboxDraftSource,
  sandboxBaseSuggestions,
  sandboxRepositoryChoice,
  resolveBranchSelectionTarget,
  resolveDraftEnvModeAfterBranchChange,
  resolveEnvironmentSelectionAfterBranchChange,
  resolveLocalSandboxFallbackSource,
  resolveBranchToolbarValue,
  resolveConfirmedSelectedRef,
  resolveLocalCheckoutBranchMismatch,
  sanitizeNewRefName,
  shouldIncludeBranchPickerItem,
  isBranchHoldCurrent,
} from "./BranchToolbar.logic";

describe("resolveDraftEnvModeAfterBranchChange", () => {
  it("switches to local mode when returning from an existing worktree to the main worktree", () => {
    expect(
      resolveDraftEnvModeAfterBranchChange({
        nextWorktreePath: null,
        currentWorktreePath: "/repo/.t3/worktrees/feature-a",
        effectiveEnvMode: "worktree",
      }),
    ).toBe("local");
  });

  it("uses worktree mode when selecting a ref already attached to a worktree", () => {
    expect(
      resolveDraftEnvModeAfterBranchChange({
        nextWorktreePath: "/repo/.t3/worktrees/feature-a",
        currentWorktreePath: null,
        effectiveEnvMode: "local",
      }),
    ).toBe("worktree");
  });
});

describe("resolveEnvironmentSelectionAfterBranchChange", () => {
  it.each([
    ["a remote base keeps Auto balance", false, true, undefined, "auto"],
    ["a remote base keeps a hand-picked machine", false, true, "manual", "manual"],
    ["the default base fill keeps Auto balance", true, false, "auto", "auto"],
    ["a local branch pins its machine", false, false, "auto", "manual"],
  ] as const)("%s", (_label, automatic, remoteBase, current, expected) => {
    expect(resolveEnvironmentSelectionAfterBranchChange({ automatic, remoteBase, current })).toBe(
      expected,
    );
  });
});

describe("resolveBranchToolbarValue", () => {
  it.each([
    ["the checkout's branch", "local", null, "feature", "feature"],
    ["the thread's branch until status loads", "local", null, undefined, "main"],
    ["the new worktree's base, not the checkout's", "worktree", null, null, "main"],
  ] as const)("shows %s", (_label, envMode, activeWorktreePath, currentGitBranch, expected) => {
    expect(
      resolveBranchToolbarValue({
        envMode,
        activeWorktreePath,
        activeThreadBranch: "main",
        currentGitBranch,
      }),
    ).toBe(expected);
  });
});

describe("resolveLocalCheckoutBranchMismatch", () => {
  it("detects when a local thread is associated with a different branch than the checkout", () => {
    expect(
      resolveLocalCheckoutBranchMismatch({
        effectiveEnvMode: "local",
        activeWorktreePath: null,
        activeThreadBranch: "feature/thread",
        currentGitBranch: "feature/current",
      }),
    ).toEqual({
      threadBranch: "feature/thread",
      currentBranch: "feature/current",
    });
  });
});

describe("dedupeRemoteBranchesWithLocalMatches", () => {
  it.each([
    ["feature/demo", "origin/feature/demo", true],
    ["feature/demo", "feature/demo", false],
  ])("filters origin ref %s / %s (hidden: %s)", (localName, remoteName, hidden) => {
    const input: VcsRef[] = [
      {
        name: localName,
        current: false,
        isDefault: false,
        worktreePath: null,
      },
      {
        name: remoteName,
        isRemote: true,
        remoteName: "origin",
        current: false,
        isDefault: false,
        worktreePath: null,
      },
      {
        name: "origin/feature/remote-only",
        isRemote: true,
        remoteName: "origin",
        current: false,
        isDefault: false,
        worktreePath: null,
      },
    ];

    const result = dedupeRemoteBranchesWithLocalMatches(input);
    const expected = hidden ? [input[0], input[2]] : input;
    expect(result).toEqual(expected);
    for (const [index, ref] of result.entries()) {
      expect(ref).toBe(expected[index]);
    }
  });
});

describe("resolveBranchSelectionTarget", () => {
  it("reuses an existing secondary worktree for the selected ref", () => {
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo/nested-checkout/packages/app",
        activeProjectCheckoutRoot: "/repo/nested-checkout",
        activeWorktreePath: null,
        refName: { isDefault: true, worktreePath: "/repo" },
      }),
    ).toEqual({
      checkoutCwd: "/repo",
      nextWorktreePath: "/repo",
      reuseExistingWorktree: true,
      staysInActiveCheckout: false,
    });
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo",
        activeWorktreePath: "/repo/.t3/worktrees/feature-a",
        refName: {
          isDefault: false,
          worktreePath: "/repo/.t3/worktrees/feature-b",
        },
      }),
    ).toEqual({
      checkoutCwd: "/repo/.t3/worktrees/feature-b",
      nextWorktreePath: "/repo/.t3/worktrees/feature-b",
      reuseExistingWorktree: true,
      staysInActiveCheckout: false,
    });
  });

  it("switches back to the main repo when the ref already lives there", () => {
    // A subdirectory project's own checkout is reported at the repository root.
    // The checkout root is undefined until the project's status loads.
    for (const [activeProjectCwd, activeWorktreePath, activeProjectCheckoutRoot] of [
      ["/repo", "/repo/.t3/worktrees/feature-a", "/repo"],
      ["/repo/packages/app", "/repo/.t3/worktrees/feature-a", "/repo"],
      ["/repo/packages/app", null, "/repo"],
      ["/repo/packages/app", "/repo/.t3/worktrees/feature-a", undefined],
      ["/repo/packages/app", null, undefined],
    ] as const) {
      expect(
        resolveBranchSelectionTarget({
          activeProjectCwd,
          activeProjectCheckoutRoot,
          activeWorktreePath,
          refName: {
            isDefault: true,
            worktreePath: "/repo",
          },
        }),
      ).toEqual({
        checkoutCwd: "/repo",
        nextWorktreePath: null,
        reuseExistingWorktree: true,
        // A ref listed in the thread's own checkout may be stale, so it is checked out, not assumed.
        staysInActiveCheckout: activeWorktreePath === null,
      });
    }
  });

  it("keeps checkout in the current worktree for non-default refs", () => {
    expect(
      resolveBranchSelectionTarget({
        activeProjectCwd: "/repo",
        activeWorktreePath: "/repo/.t3/worktrees/feature-a",
        refName: {
          isDefault: false,
          worktreePath: null,
        },
      }),
    ).toEqual({
      checkoutCwd: "/repo/.t3/worktrees/feature-a",
      nextWorktreePath: "/repo/.t3/worktrees/feature-a",
      reuseExistingWorktree: false,
      staysInActiveCheckout: true,
    });
  });
});

describe("isWorktreeChangeBlocked", () => {
  const runtime = (status: "preparing" | "running" | "completed") => ({
    status,
    activeRunId: status === "completed" ? null : RunId.make("run"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
  });

  it.each([
    ["preparing", "/repo/wt-a", null, true],
    ["running", "/repo/wt-a", "/repo/wt-b", true],
    ["running", "/repo/wt-a", "/repo/wt-a", false],
    ["completed", "/repo/wt-a", null, false],
  ] as const)(
    "a %s turn moving %s -> %s is blocked: %s",
    (status, currentWorktreePath, nextWorktreePath, blocked) => {
      expect(
        isWorktreeChangeBlocked({
          runtime: runtime(status),
          currentWorktreePath,
          nextWorktreePath,
        }),
      ).toBe(blocked);
    },
  );
});

describe("shouldIncludeBranchPickerItem", () => {
  it("matches a Greek branch when the lowercased query ends in final sigma", () => {
    for (const normalizedQuery of ["feature/ΟΣ".toLowerCase(), "feature/οσ"]) {
      expect(
        shouldIncludeBranchPickerItem({
          itemValue: "feature/ΟΣΑ",
          normalizedQuery,
          createBranchItemValue: null,
          checkoutPullRequestItemValue: null,
        }),
      ).toBe(true);
    }
  });
});

describe("isBranchHoldCurrent", () => {
  const environmentId = EnvironmentId.make("env-a");
  const hold = {
    branch: "feature",
    environmentId,
    checkouts: [{ cwd: "/repo", replaces: "main" }],
  };
  const current = { canonicalBranch: "main", environmentId, cwd: "/repo" };

  it("keeps showing the checked-out branch while status still reports the old one", () => {
    expect(isBranchHoldCurrent(hold, current)).toBe(true);
  });

  it("lets go once status moves, even to a different branch than the checkout", () => {
    for (const canonicalBranch of ["feature", "other", null]) {
      expect(isBranchHoldCurrent(hold, { ...current, canonicalBranch })).toBe(false);
    }
  });
});

describe("sanitizeNewRefName", () => {
  it("collapses a run of whitespace into a single dash", () => {
    expect(sanitizeNewRefName("new   branch")).toBe("new-branch");
  });
});

const localEnvironmentId = EnvironmentId.make("environment-local");
const remoteEnvironmentId = EnvironmentId.make("environment-remote");

describe("deriveSandboxRunChoices", () => {
  const account = (label: string): SandboxAccountConfig => ({
    label,
    provider: "boat",
    providerEnvironment: null,
    size: "small",
    stopAfterHours: 8,
    machineSetupScript: null,
    env: [],
  });
  const owner = (
    environmentId: EnvironmentId,
    label: string,
    accounts: Record<string, SandboxAccountConfig>,
    sandboxes = true,
  ) => ({
    environmentId,
    label,
    serverConfig: {
      environment: { capabilities: { sandboxes } },
      settings: { sandboxAccounts: accounts },
    },
  });

  it("offers one entry per account, without naming a sole owner", () => {
    expect(
      deriveSandboxRunChoices([
        owner(localEnvironmentId, "This device", {
          work: account("Work"),
          personal: account("Personal"),
        }),
        owner(remoteEnvironmentId, "Build box", {}),
      ]).map((choice) => choice.label),
    ).toEqual(["New sandbox · Personal", "New sandbox · Work"]);
  });

  it("names the owner when several environments offer accounts", () => {
    const choices = deriveSandboxRunChoices([
      owner(localEnvironmentId, "This device", { work: account("Work") }),
      owner(remoteEnvironmentId, "Build box", { work: account("Work") }),
    ]);
    expect(choices.map((choice) => choice.label)).toEqual([
      "New sandbox · Work on This device",
      "New sandbox · Work on Build box",
    ]);
    expect(new Set(choices.map((choice) => choice.value)).size).toBe(2);
    expect(choices[1]).toMatchObject({
      ownerEnvironmentId: remoteEnvironmentId,
      accountId: SandboxAccountId.make("work"),
    });
  });

  it("skips environments that do not serve sandboxes", () => {
    expect(
      deriveSandboxRunChoices([
        owner(localEnvironmentId, "This device", { work: account("Work") }, false),
      ]),
    ).toEqual([]);
  });
});

describe("resolveSandboxDraftSend", () => {
  const owner = EnvironmentId.make("environment-owner");
  const work = SandboxAccountId.make("work");
  const choice = {
    value: `sandbox:${owner}:${work}`,
    ownerEnvironmentId: owner,
    accountId: work,
    label: "New sandbox · Work",
  };

  it("launches the picked sandbox while its owner offers the account", () => {
    expect(
      resolveSandboxDraftSend({ ownerEnvironmentId: owner, accountId: work }, [choice]),
    ).toEqual({ _tag: "Sandbox", choice });
  });

  it("refuses rather than runs locally while the picked owner is unavailable", () => {
    expect(resolveSandboxDraftSend({ ownerEnvironmentId: owner, accountId: work }, [])).toEqual({
      _tag: "Unavailable",
    });
  });

  it("sends a draft that picked no sandbox in its own environment", () => {
    expect(resolveSandboxDraftSend(null, [choice])).toEqual({ _tag: "Environment" });
  });
});

describe("resolveSandboxDraftSource", () => {
  const checkout = repositoryIdentityFromRemotes(
    [{ name: "origin", url: "https://github.com/Example/App.git" }],
    sourceControlClients,
  );
  const other = SandboxRemoteUrl.make("https://github.com/Example/Other.git");
  const release = { _tag: "branch" as const, name: SandboxBranchName.make("release") };

  it("clones the project's remote from the default branch", () => {
    expect(resolveSandboxDraftSource({}, checkout)).toEqual({
      remoteUrl: "https://github.com/Example/App.git",
      base: { _tag: "default" },
    });
  });

  it("clones the repository the draft names instead of its project's, from its base", () => {
    expect(resolveSandboxDraftSource({ remoteUrl: other, base: release }, checkout)).toEqual({
      remoteUrl: other,
      base: release,
    });
  });

  it("has no source for a project without a remote until the draft names a repository", () => {
    expect(resolveSandboxDraftSource({ base: release }, null)).toBeNull();
    expect(resolveSandboxDraftSource({ remoteUrl: other }, null)).toEqual({
      remoteUrl: other,
      base: { _tag: "default" },
    });
  });
});

describe("sandboxRepositoryChoice", () => {
  const project = SandboxRemoteUrl.make("https://github.com/Example/App.git");

  it("offers the project's repository while nothing is typed, and nothing without one", () => {
    expect(sandboxRepositoryChoice("", project)).toEqual({ _tag: "project", remoteUrl: project });
    expect(sandboxRepositoryChoice("  ", project)).toEqual({ _tag: "project", remoteUrl: project });
    expect(sandboxRepositoryChoice("", null)).toBeNull();
  });

  it("offers only the typed repository once something is typed, as its HTTPS clone URL", () => {
    expect(sandboxRepositoryChoice("Example/Other", project)).toEqual({
      _tag: "typed",
      remoteUrl: "https://github.com/Example/Other.git",
    });
    expect(sandboxRepositoryChoice("git@github.com:Example/Other.git", null)).toEqual({
      _tag: "typed",
      remoteUrl: "https://github.com/Example/Other.git",
    });
    expect(sandboxRepositoryChoice("~/code/other", project)).toBeNull();
  });

  it("follows the project when its own repository is typed, in any spelling", () => {
    expect(sandboxRepositoryChoice("Example/App", project)).toEqual({
      _tag: "project",
      remoteUrl: project,
    });
    expect(sandboxRepositoryChoice("git@github.com:example/app.git", project)).toEqual({
      _tag: "project",
      remoteUrl: project,
    });
  });
});

describe("sandboxBaseSuggestions", () => {
  const ref = (name: string, remoteName?: string): VcsRef => ({
    name,
    current: false,
    isDefault: false,
    worktreePath: null,
    isRemote: remoteName !== undefined,
    ...(remoteName === undefined ? {} : { remoteName }),
  });
  const refs = [
    ref("main"),
    ref("local-only"),
    ref("origin/main", "origin"),
    ref("origin/feature/login", "origin"),
    ref("upstream/release", "upstream"),
  ];

  it("offers the branches of the remote the sandbox clones, by name", () => {
    const plain = repositoryIdentityFromRemotes(
      [{ name: "origin", url: "https://github.com/Example/App.git" }],
      sourceControlClients,
    );
    expect(sandboxBaseSuggestions(refs, plain)).toEqual(["main", "feature/login"]);
  });

  it("offers a fork's own branches, not its upstream's", () => {
    const fork = repositoryIdentityFromRemotes(
      [
        { name: "upstream", url: "https://github.com/Example/App.git" },
        { name: "origin", url: "https://github.com/Me/App.git" },
      ],
      sourceControlClients,
    );
    expect(sandboxBaseSuggestions(refs, fork)).toEqual(["main", "feature/login"]);
  });

  it("offers the sole remote's branches whatever it is named", () => {
    const upstreamOnly = repositoryIdentityFromRemotes(
      [{ name: "upstream", url: "https://github.com/Example/App.git" }],
      sourceControlClients,
    );
    expect(sandboxBaseSuggestions(refs, upstreamOnly)).toEqual(["release"]);
  });
});

describe("resolveConfirmedSelectedRef", () => {
  const listed: VcsRef = {
    name: "previous",
    isRemote: false,
    current: false,
    isDefault: false,
    worktreePath: "/worktree-b",
  };

  it.each([
    [
      "the claimed worktree still has it checked out",
      [{ ...listed, current: true }],
      "/worktree-b",
    ],
    ["the claimed worktree lists it but not as current", [listed], null],
  ] as const)("%s", (_label, refs, expected) => {
    expect(resolveConfirmedSelectedRef(listed, refs === null ? null : { refs }).worktreePath).toBe(
      expected,
    );
  });
});

describe("resolveLocalSandboxFallbackSource", () => {
  it("slugifies folder paths to a local synthetic repository URL with default base", () => {
    expect(resolveLocalSandboxFallbackSource("/Users/alice/My Cool Project/", {})).toEqual({
      remoteUrl: SandboxRemoteUrl.make("https://local.t3.invalid/local/my-cool-project"),
      base: { _tag: "default" },
    });
  });

  it("preserves explicit base branch and falls back to project when no slug chars remain", () => {
    const release = { _tag: "branch" as const, name: SandboxBranchName.make("release") };
    expect(resolveLocalSandboxFallbackSource("///---///", { base: release })).toEqual({
      remoteUrl: SandboxRemoteUrl.make("https://local.t3.invalid/local/project"),
      base: release,
    });
  });
});
