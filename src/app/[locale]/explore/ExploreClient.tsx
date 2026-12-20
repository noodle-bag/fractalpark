'use client';

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import ExploreWorkerFractalCanvas from '@/components/fractal/ExploreWorkerFractalCanvas';
import { FormulaPanel } from '@/components/fractal/FormulaPanel';
import { ColoringPanel } from '@/components/fractal/ColoringPanel';
import { TransformPanel } from '@/components/fractal/TransformPanel';
import { RenderPanel } from '@/components/fractal/RenderPanel';
import { AnimationPanel } from '@/components/fractal/AnimationPanel';
import { PositionSummaryPanel } from '@/components/fractal/PositionSummaryPanel';
import { ArtworkActions } from '@/components/fractal/ArtworkActions';
import { ExploreInspector } from '@/components/fractal/ExploreInspector';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { documentToExploreHref } from '@/lib/url-params';
import { trackEvent } from '@/components/analytics/PageViewTracker';
import { useExploreDocumentState } from '@/hooks/useExploreDocumentState';
import { useOutputHint } from '@/hooks/useOutputHint';
import { useArtworkActions } from '@/hooks/useArtworkActions';
import { useCloudDraftSession } from '@/hooks/useCloudDraftSession';
import { useCloudFormulaLibrary } from '@/hooks/useCloudFormulaLibrary';
import { useCloudSession } from '@/components/cloud/CloudSessionProvider';
import { useLayout } from '@/components/layout/LayoutContext';
import { resolveCustomFormula } from '@/lib/formula-resolver';
import AnimatedFractalCanvas from '@/components/fractal/AnimatedFractalCanvas';
import { AlertTriangle, Maximize2, Minimize2 } from 'lucide-react';
import {
  DEFAULT_FRACTAL_DOCUMENT,
  type FractalDocument,
} from '@/engine/document';
import {
  normalizeAnimationPlaybackSpeed,
  type AnimationPlaybackSpeed,
} from '@/engine/animation/playback';
import { buildTimeline, totalDuration } from '@/engine/animation/interpolate';
import type { FormulaSelectionRequest } from '@/engine/frm/authoring';
import { getDefaultBounds } from '@/engine/plugins/formula-catalog';
import type { PluginParamRecord, PluginParamValue } from '@/engine/types';
import {
  CUSTOM_FORMULAS_CHANGED_EVENT,
  readEffectiveFormulaAssets,
} from '@/lib/formula-resolver';
import { captureThumbnail } from '@/lib/capture-thumbnail';
import { readFractalDocumentEnvelope } from '@/engine/document-envelope';
import { consumeRemixHandoff } from '@/lib/remix-handoff';
import { parseRemixSource } from '@/lib/remix-source';
import {
  parseEditorToExploreIntent,
  stripEditorToExploreIntent,
} from '@/lib/frm-editor';
import {
  parsePublishedFormulaExploreIntent,
  stripPublishedFormulaExploreIntent,
} from '@/lib/published-formula-handoff';
import {
  resolveFormulaReference,
  readSessionFormulaAssets,
  type FormulaResolution,
} from '@/lib/formula-resolver';
import { pluginRegistry } from '@/engine/plugins/registry';
import {
  resolveApplicationPublishedDefaultProfileV1,
} from '@/engine/formulas/v1/published-default-profile-corrections-v1';
import { resolveFormulaRuntimeCapabilityV1 } from '@/engine/formulas/v1/formula-runtime-capability-v1';
import { bindPublishedRenderingSourceV1 } from '@/engine/formulas/v1/published-rendering-source-v1';
import { registerBuiltins } from '@/engine/plugins/builtins';
import { resolveEffectiveSmoothMethod } from '@/engine/frm/smooth-capability';
import { resolveRendererPipelineVersion } from '@/engine/frm/semantics-version';
import { getFormulaUniformDefaults } from '@/lib/formula-documents';
import { applyPublishedFormulaProfile } from '@/lib/published-formula-profile';
import {
  isStandardFormulaIdV1,
  type PublishedFormulaDescriptorV1,
} from '@/engine/formulas/v1';
import { getPublishedFormulaLibraryClient, resetPublishedFormulaLibraryClient } from '@/lib/published-formula-library';
import { getExploreDefaultDocument, getExploreDefaultFormula, type ExploreDefaultFormula } from '@/lib/explore-default-formula';
import { partitionPublishedFormulaParams } from '@/lib/published-formula-params';
import { resolveRecoveredPublishedRenderingPluginV1 } from '@/engine/formulas/v1/recovered-quantization-rendering-v1';
import {
  analyticsValuesEqual,
  CreatorAnalyticsSession,
  trackFormulaSelection,
  resolveCreatorRemixSource,
  type CreatorChangeAttribution,
  type CreatorChangeType,
  type CreatorRemixSource,
} from '@/lib/creator-analytics';
import {
  PublishedFormulaActionCoordinator,
  PublishedFormulaSelectionCoordinator,
  pickPublishedFormulaLuckyRow,
  type PublishedFormulaBeforeApply,
  type PublishedFormulaSelectionResult,
} from '@/lib/published-formula-selection';

type ExploreFormulaResolution =
  | FormulaResolution
  | {
      success: false;
      formulaId: string;
      code: 'storage-invalid';
      errors: string[];
    };

const EMPTY_PLUGIN_PARAMS: PluginParamRecord = {};

function creatorDocumentState(document: FractalDocument) {
  return {
    scene: document.scene,
    formula: document.formula,
    coloring: document.coloring,
    transform: document.transform,
    render: document.render,
    animation: document.animation,
    assets: document.assets,
  };
}

function ExploreClient({ posterImage }: { posterImage?: string }) {
  const locale = useLocale();
  const t = useTranslations('explore');
  const [resetFailed, setResetFailed] = useState(false);
  const searchParams = useSearchParams();
  const router = useRouter();
  const { setConfig } = useLayout();
  const initialEmptyEntryRef = useRef(searchParams.size === 0);
  const [initialEntryDocument] = useState(() => initialEmptyEntryRef.current ? getExploreDefaultDocument() : undefined);
  const needsEntryDefaultRef = useRef(initialEmptyEntryRef.current);
  const entryDefaultStartedRef = useRef(false);
  const [entryDefaultBootstrap] = useState<ExploreDefaultFormula | null>(() =>
    initialEmptyEntryRef.current ? getExploreDefaultFormula() : null
  );
  const [entryDefaultRetryRevision, setEntryDefaultRetryRevision] = useState(0);
  const [entryDefaultFailed, setEntryDefaultFailed] = useState(false);
  const [entryDefaultReady, setEntryDefaultReady] = useState(false);
  const initialHandoffIntentRef = useRef(
    parseEditorToExploreIntent(new URLSearchParams(searchParams.toString()))
  );
  const [pendingRemixCompletion, setPendingRemixCompletion] =
    useState<CreatorRemixSource | null>(
      resolveCreatorRemixSource(
        parseRemixSource(new URLSearchParams(searchParams.toString())),
      ),
    );
  const initializedRef = useRef(false);
  const handoffConsumedRef = useRef<string | null>(null);
  const publishedHandoffConsumedRef = useRef<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Presentation consumes the existing URL writer's output, never re-encodes
  // artwork state or applies its own identity/default qualification.
  const projectedHrefRef = useRef<string | null>(null);
  const getProjectedArtworkHref = useCallback(() => projectedHrefRef.current, []);
  const [publishedActionPendingCount, setPublishedActionPendingCount] = useState(0);
  const [publishedRestoreRevision, setPublishedRestoreRevision] = useState(0);
  const [publishedRestoreFailed, setPublishedRestoreFailed] = useState<string | null>(null);
  const failedRestoreKeyRef = useRef<string | null>(null);
  const publishedPendingActionsRef = useRef(new Set<number>());
  const isExploreMountedRef = useRef(true);
  const publishedActionRef = useRef(new PublishedFormulaActionCoordinator());
  const publishedRestoreActionRef = useRef(new PublishedFormulaActionCoordinator());
  const publishedSelectionRef = useRef(new PublishedFormulaSelectionCoordinator());
  const publishedRestoreRef = useRef(new PublishedFormulaSelectionCoordinator());
  const creatorAnalyticsRef = useRef<CreatorAnalyticsSession | null>(null);
  creatorAnalyticsRef.current ??= new CreatorAnalyticsSession();
  const [renderAttribution, setRenderAttribution] =
    useState<CreatorChangeAttribution | null>(null);
  const markCreatorChange = useCallback((changeType: CreatorChangeType) => {
    const attribution = creatorAnalyticsRef.current!.noteChange(changeType);
    setRenderAttribution(attribution);
  }, []);
  const clearPendingCreatorChange = useCallback(() => {
    creatorAnalyticsRef.current!.clearPendingChange();
    setRenderAttribution(null);
  }, []);
  const cancelPublishedFormulaActions = useCallback(() => {
    needsEntryDefaultRef.current = false;
    setResetFailed(false);
    publishedActionRef.current.cancel();
    publishedSelectionRef.current.cancel();
    publishedRestoreActionRef.current.cancel();
    publishedRestoreRef.current.cancel();
    publishedPendingActionsRef.current.clear();
    setPublishedActionPendingCount(0);
    setPublishedRestoreRevision((revision) => revision + 1);
  }, []);

  const {
    document,
    runtimeParams,
    updateBounds,
    updateFormula,
    updateColoring,
    updateTransform,
    updateRender,
    updateAnimation,
    replacePluginParamDomains,
    applyPublishedFormulaSelection,
    canUndoPublishedFormulaSelection,
    undoPublishedFormulaSelection,
    clearPublishedFormulaSelectionUndo,
    selectBuiltInFormula,
    loadFromDocument,
  } = useExploreDocumentState(
    new URLSearchParams(searchParams.toString()),
    cancelPublishedFormulaActions,
    initialEntryDocument,
  );

  const {
    paletteIndex,
    maxIterations,
    bounds,
    isJulia,
    juliaC,
    power,
    formula,
    outsideColoring,
    insideColoring,
    transformId,
    pluginParams = EMPTY_PLUGIN_PARAMS,
    orbitTrap,
    useSSAA,
    adaptiveIterations,
    lighting,
    customGradient,
  } = runtimeParams;
  const currentFormulaPlugin = pluginRegistry.getFormula(formula);
  const canEditJulia = resolveFormulaRuntimeCapabilityV1(
    formula,
    currentFormulaPlugin,
  ).supportsEditing;
  const [pickToast, setPickToast] = useState<string | null>(null);
  const keyframes = useMemo(
    () => document.animation?.viewKeyframes ?? [],
    [document.animation?.viewKeyframes]
  );
  const animationSpeed = normalizeAnimationPlaybackSpeed(document.animation?.speed);
  const animationDuration = useMemo(
    () => keyframes.length >= 2 ? totalDuration(buildTimeline(keyframes)) : 0,
    [keyframes],
  );
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [artworkToolbarTarget, setArtworkToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState('formula');
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [workspaceFullscreen, setWorkspaceFullscreen] = useState(false);
  const [formulaResolution, setFormulaResolution] =
    useState<ExploreFormulaResolution | null>(null);
  const [publishedDescriptor, setPublishedDescriptor] =
    useState<PublishedFormulaDescriptorV1 | null>(null);
  const [handoffTargetId, setHandoffTargetId] = useState<string | null>(() =>
    initialHandoffIntentRef.current.status === 'valid'
      ? initialHandoffIntentRef.current.formulaId
      : null
  );
  const [handoffError, setHandoffError] =
    useState<ExploreFormulaResolution | null>(() => {
      const intent = initialHandoffIntentRef.current;
      if (intent.status !== 'invalid') return null;
      return {
        success: false,
        formulaId: intent.formulaId,
        code: 'storage-invalid',
        errors: [
          intent.reason === 'missing'
            ? 'Missing custom formula handoff.'
            : 'Invalid custom formula handoff.',
        ],
      };
    });
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const [isFrameReady, setIsFrameReady] = useState(false);
  const pickToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setConfig({ hideFooter: true });
    return () => setConfig({ hideFooter: false });
  }, [setConfig]);

  useEffect(() => () => setConfig({ hideNavbar: false }), [setConfig]);

  const enterWorkspaceFullscreen = useCallback(() => {
    setInspectorCollapsed(true);
    setWorkspaceFullscreen(true);
    setConfig({ hideNavbar: true });
  }, [setConfig]);

  const exitWorkspaceFullscreen = useCallback(() => {
    setInspectorCollapsed(false);
    setWorkspaceFullscreen(false);
    setConfig({ hideNavbar: false });
  }, [setConfig]);

  useEffect(() => {
    if (!workspaceFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      exitWorkspaceFullscreen();
    };
    globalThis.document.addEventListener('keydown', handleKeyDown);
    return () => globalThis.document.removeEventListener('keydown', handleKeyDown);
  }, [exitWorkspaceFullscreen, workspaceFullscreen]);

  // Cloud surfaces hoist above every consumer effect (deps evaluate at
  // render time — declaring them later would be a TDZ crash).
  const cloudDraft = useCloudDraftSession();
  const { state: cloudSessionState, openSignIn } = useCloudSession();
  const cloudFormulas = useCloudFormulaLibrary();

  const effectiveIterations = useMemo(() => {
    if (!adaptiveIterations) return maxIterations;
    const zoomFactor = Math.log2(Math.max(bounds.zoom, 0.0001));
    const extra = Math.max(0, Math.round(zoomFactor * 18));
    return Math.min(2000, maxIterations + extra);
  }, [adaptiveIterations, maxIterations, bounds.zoom]);

  // URL projection starts only after the first client commit.
  useEffect(() => {
    initializedRef.current = true;
  }, []);

  // This one-time identity handoff is intentionally separate from the URL codec.
  useEffect(() => {
    const currentParams = new URLSearchParams(searchParams.toString());
    const intent = parseEditorToExploreIntent(currentParams);
    if (intent.status === 'none') return;

    const handoffKey = `${intent.status}:${intent.formulaId}`;
    if (handoffConsumedRef.current === handoffKey) return;
    handoffConsumedRef.current = handoffKey;

    if (intent.status === 'invalid') {
      queueMicrotask(() => {
        setHandoffTargetId(null);
        setHandoffError({
          success: false,
          formulaId: intent.formulaId,
          code: 'storage-invalid',
          errors: [
            intent.reason === 'missing'
              ? 'Missing custom formula handoff.'
              : 'Invalid custom formula handoff.',
          ],
        });
        router.replace(
          stripEditorToExploreIntent(locale, currentParams),
          { scroll: false }
        );
      });
      return;
    }

    try {
      const resolution = resolveFormulaReference(
        intent.formulaId,
        readSessionFormulaAssets()
      );
      if (!resolution.success) {
        // Cloud rescue (N13): a fresh tab has an empty session registry —
        // the formula may still live in the owner's cloud library.
        if (
          resolution.code === 'formula-not-found' &&
          cloudSessionState.status === 'authenticated'
        ) {
          void cloudFormulas.ensureRegistered(intent.formulaId).then((ok) => {
            const retry = ok
              ? resolveFormulaReference(intent.formulaId, readSessionFormulaAssets())
              : resolution;
            if (retry.success) {
              queueMicrotask(() => {
                setHandoffTargetId(intent.formulaId);
                setHandoffError(null);
                updateFormula({
                  formulaId: intent.formulaId,
                  params: { formula: getFormulaUniformDefaults(retry.plugin) },
                });
                updateBounds(
                  retry.experienceHint?.bounds ??
                    getDefaultBounds(intent.formulaId)
                );
                if (retry.experienceHint?.coloring) {
                  updateColoring({
                    customGradient: null,
                    ...retry.experienceHint.coloring,
                  });
                }
                router.replace(
                  stripEditorToExploreIntent(locale, currentParams),
                  { scroll: false }
                );
              });
            } else {
              queueMicrotask(() => {
                setHandoffTargetId(null);
                setHandoffError(retry);
                router.replace(
                  stripEditorToExploreIntent(locale, currentParams),
                  { scroll: false }
                );
              });
            }
          });
          return;
        }
        queueMicrotask(() => {
          setHandoffTargetId(null);
          setHandoffError(resolution);
          router.replace(
            stripEditorToExploreIntent(locale, currentParams),
            { scroll: false }
          );
        });
        return;
      }

      queueMicrotask(() => {
        setHandoffTargetId(intent.formulaId);
        setHandoffError(null);
        updateFormula({
          formulaId: intent.formulaId,
          params: { formula: getFormulaUniformDefaults(resolution.plugin) },
        });
        updateBounds(
          resolution.experienceHint?.bounds ??
            getDefaultBounds(intent.formulaId)
        );
        if (resolution.experienceHint?.coloring) {
          updateColoring({
            customGradient: null,
            ...resolution.experienceHint.coloring,
          });
        }
        router.replace(
          stripEditorToExploreIntent(locale, currentParams),
          { scroll: false }
        );
      });
    } catch (error) {
      queueMicrotask(() => {
        setHandoffTargetId(null);
        setHandoffError({
          success: false,
          formulaId: intent.formulaId,
          code: 'storage-invalid',
          errors: [
            error instanceof Error
              ? error.message
              : 'Custom formula storage is invalid.',
          ],
        });
        router.replace(
          stripEditorToExploreIntent(locale, currentParams),
          { scroll: false }
        );
      });
    }
  }, [locale, router, searchParams, updateBounds, updateColoring, updateFormula]);

  useEffect(() => {
    const resolveCurrentFormula = () => {
      try {
        // A Standard plugin can survive a client-side route remount in the
        // module registry. It is not ready for this document until its
        // validated descriptor has been re-associated and URL params have
        // passed the same partition/normalization boundary as a cold load.
        if (
          isStandardFormulaIdV1(formula) &&
          publishedDescriptor?.formulaId !== formula
        ) {
          setFormulaResolution({
            success: false,
            formulaId: formula,
            code: 'formula-not-found',
            errors: ['Standard formula descriptor is not resolved.'],
          });
          return;
        }
        setFormulaResolution(
          // v0.4.16: session-registered sources replace the local library;
          // the registry's transient fallback covers formulas registered
          // by draft loads and editor visits this session.
          resolveFormulaReference(formula, readSessionFormulaAssets())
        );
      } catch (error) {
        setFormulaResolution({
          success: false,
          formulaId: formula,
          code: 'storage-invalid',
          errors: [
            error instanceof Error
              ? error.message
              : 'Custom formula storage is invalid.',
          ],
        });
      }
    };

    resolveCurrentFormula();
    window.addEventListener(
      CUSTOM_FORMULAS_CHANGED_EVENT,
      resolveCurrentFormula
    );
    return () => {
      window.removeEventListener(
        CUSTOM_FORMULAS_CHANGED_EVENT,
        resolveCurrentFormula
      );
    };
  }, [formula, publishedDescriptor]);

  // Standard UUID restoration is descriptor-gated even when its plugin is
  // already warm in the module registry. The index is validated first and
  // only the selected Definition is fetched. URL `pp` values are then split
  // across formula/coloring/transform descriptors in one document update.
  useEffect(() => {
    if (!isStandardFormulaIdV1(formula)) return;
    if (publishedDescriptor?.formulaId === formula) return;
    // The empty entry owns its in-bundle default Definition. Restoring this
    // UUID through the full index would reintroduce a first-load dependency.
    if (needsEntryDefaultRef.current && formula === entryDefaultBootstrap?.row.formulaId) return;
    if (publishedActionPendingCount > 0) return;

    const target = formula;
    const attemptKey = `${target}:${publishedRestoreRevision}`;
    if (failedRestoreKeyRef.current === attemptKey) return;
    let active = true;
    const publishedRestoreAction = publishedRestoreActionRef.current;
    const restoreGeneration = publishedRestoreAction.begin();
    const publishedRestore = publishedRestoreRef.current;
    const timeout = setTimeout(() => {
      if (!active || !publishedRestoreAction.isCurrent(restoreGeneration)) return;
      failedRestoreKeyRef.current = attemptKey;
      setPublishedRestoreFailed(target);
      publishedRestore.cancel();
      publishedRestoreAction.cancel();
      resetPublishedFormulaLibraryClient();
    }, 10000);
    void getPublishedFormulaLibraryClient().then(async (clientResult) => {
      if (
        !active ||
        !publishedRestoreAction.isCurrent(restoreGeneration)
      ) return;
      if (!clientResult.ok) {
        failedRestoreKeyRef.current = attemptKey;
        setPublishedRestoreFailed(target);
        return;
      }
      const row = clientResult.value.get(target);
      if (!row) {
        failedRestoreKeyRef.current = attemptKey;
        setPublishedRestoreFailed(target);
        return;
      }

      const result = await publishedRestore.select(
        target,
        clientResult.value,
        (artifact) => {
          if (
            !active ||
            !publishedRestoreAction.isCurrent(restoreGeneration)
          ) return;
          registerBuiltins({ quiet: true });
          const restoredParams = partitionPublishedFormulaParams(
            artifact.descriptor,
            {
              formula: document.formula.params?.formula,
              outside: document.coloring.params?.outside,
              inside: document.coloring.params?.inside,
              transform: document.transform.params?.transform,
            },
            {
              outside: pluginRegistry.getOutsideColoring(
                document.coloring.outsideColoringId,
              )?.uniforms,
              inside: pluginRegistry.getInsideColoring(
                document.coloring.insideColoringId,
              )?.uniforms,
              transform: pluginRegistry.getTransform(
                document.transform.transformId,
              )?.uniforms,
            },
          );
          pluginRegistry.register(
            resolveRecoveredPublishedRenderingPluginV1(
              bindPublishedRenderingSourceV1(artifact),
              pluginRegistry.getFormula(row.displayName),
            ),
          );
          replacePluginParamDomains(restoredParams);
          setPublishedDescriptor(artifact.descriptor);
          setPublishedRestoreFailed(null);
          setFormulaResolution(
            resolveFormulaReference(target, readSessionFormulaAssets()),
          );
        },
      );
      if (active && !result.ok && result.code !== 'selection-superseded') {
        failedRestoreKeyRef.current = attemptKey;
        setPublishedRestoreFailed(target);
      }
    }).catch(() => {
      if (active && publishedRestoreAction.isCurrent(restoreGeneration)) {
        failedRestoreKeyRef.current = attemptKey;
        setPublishedRestoreFailed(target);
      }
    }).finally(() => clearTimeout(timeout));

    return () => {
      active = false;
      clearTimeout(timeout);
      publishedRestoreAction.cancel();
      publishedRestore.cancel();
    };
  }, [
    document.coloring.insideColoringId,
    document.coloring.outsideColoringId,
    document.coloring.params?.inside,
    document.coloring.params?.outside,
    document.formula.params?.formula,
    document.transform.params?.transform,
    document.transform.transformId,
    entryDefaultBootstrap?.row.formulaId,
    formula,
    publishedActionPendingCount,
    publishedDescriptor,
    publishedRestoreRevision,
    replacePluginParamDomains,
  ]);

  useEffect(() => {
    if (
      !handoffTargetId ||
      formula !== handoffTargetId ||
      !formulaResolution?.success ||
      formulaResolution.formulaId !== handoffTargetId
    ) {
      return;
    }
    queueMicrotask(() => setHandoffTargetId(null));
  }, [formula, formulaResolution, handoffTargetId]);

  // Cloud-authoritative draft session (ADR 0006): ?draft= loads from the
  // cloud, save writes the cloud, identity lives here and in the URL.
  const draftParam = searchParams.get('draft');
  const draftLoadConsumedRef = useRef<string | null>(null);
  const prevSessionStatusRef = useRef(cloudSessionState.status);
  // Double-fire guard for the conflict exits (review N2).
  const [conflictBusy, setConflictBusy] = useState(false);

  // Cloud rescue (v0.4.16): a custom formula this session has never seen
  // (fresh tab, cross-device library) resolves once its cloud detail is
  // fetched and registered — then the resolution effect re-runs cleanly.
  const rescueInFlightRef = useRef<string | null>(null);
  useEffect(() => {
    if (formulaResolution?.success !== false) return;
    if (formulaResolution.code !== 'formula-not-found') return;
    if (cloudSessionState.status !== 'authenticated') return;
    const target = formulaResolution.formulaId;
    if (isStandardFormulaIdV1(target)) return;
    if (rescueInFlightRef.current === target) return;
    rescueInFlightRef.current = target;
    void cloudFormulas.ensureRegistered(target).then((ok) => {
      // Guard both the slot and the current formula: a late resolve from a
      // previous target must neither clear another rescue's marker nor
      // overwrite the resolution of the formula the user moved to (N11).
      if (rescueInFlightRef.current !== target) return;
      rescueInFlightRef.current = null;
      if (!ok) return;
      if (formula !== target) return;
      setFormulaResolution(resolveFormulaReference(target, readSessionFormulaAssets()));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formulaResolution, cloudSessionState.status, formula]);

  const pinDraftParam = useCallback(
    (draftId: string | null) => {
      const params = new URLSearchParams(window.location.search);
      if (draftId) {
        params.set('draft', draftId);
      } else {
        params.delete('draft');
      }
      const query = params.toString();
      const href = `/${locale}/explore${query ? `?${query}` : ''}`;
      projectedHrefRef.current = href;
      router.replace(href, { scroll: false });
    },
    [locale, router],
  );

  // Debounced URL update — keeps the draft identity pinned so a refresh
  // reopens the same cloud draft (spec §17: Explore identity is the URL).
  useEffect(() => {
    if (!initializedRef.current) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // A published selection owns the next URL projection. Canonicalizing
      // the previous document while its index/Definition is still loading
      // can remount Explore and cancel the action before its atomic apply.
      if (publishedActionPendingCount > 0 || needsEntryDefaultRef.current) return;
      // Never project while a ?draft= load is unresolved: rebuilding the
      // URL from the canvas would erase the param before identity lands
      // and the draft would silently never load (review N1).
      if (draftParam && !cloudDraft.identity) return;
      // A cold Standard URL resolves after its single Definition is loaded.
      // Projecting before registration would omit descriptor-backed `pp`
      // values, so preserve the incoming URL until resolution succeeds.
      if (
        isStandardFormulaIdV1(document.formula.formulaId) &&
        (publishedDescriptor?.formulaId !== document.formula.formulaId ||
          !formulaResolution?.success ||
          formulaResolution.formulaId !== document.formula.formulaId)
      ) {
        return;
      }
      const newUrl = documentToExploreHref(document, locale);
      const withDraft = cloudDraft.identity
        ? `${newUrl}${newUrl.includes('?') ? '&' : '?'}draft=${cloudDraft.identity.id}`
        : newUrl;
      projectedHrefRef.current = withDraft;
      router.replace(withDraft, { scroll: false });
    }, 500);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [
    document,
    locale,
    router,
    cloudDraft.identity,
    draftParam,
    formulaResolution,
    publishedDescriptor,
    publishedActionPendingCount,
    entryDefaultReady,
  ]);

  // Anonymous remix handoff consumption (spec §17 transient): a one-shot
  // sessionStorage envelope becomes the canvas — nothing persists until
  // the user explicitly saves. Consumed once, deleted on read.
  const remixParam = searchParams.get('remix');
  const remixConsumedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!remixParam || remixConsumedRef.current === remixParam) return;
    remixConsumedRef.current = remixParam;
    const handoff = consumeRemixHandoff();
    if (!handoff) return;
    const read = readFractalDocumentEnvelope(handoff.envelope);
    if (read.mode !== 'editable') return;
    for (const asset of read.envelope.assets?.formulas ?? []) {
      resolveCustomFormula({
        id: asset.id,
        source: asset.source,
        frmSemanticsVersion: asset.frmSemanticsVersion,
      });
    }
    setPendingRemixCompletion(resolveCreatorRemixSource({
      type: 'publication',
      id: handoff.publicationId,
    }));
    cloudDraft.setPendingRemixSource({ type: 'publication', id: handoff.publicationId });
    handleLoadDocument(read.envelope.document);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remixParam]);

  const clearHandoffFailure = useCallback(() => {
    setHandoffError(null);
    setHandoffTargetId(null);
  }, []);

  const runPublishedFormulaAction = useCallback(async (
    action: (generation: number) => Promise<PublishedFormulaSelectionResult>,
  ): Promise<PublishedFormulaSelectionResult> => {
    cancelPublishedFormulaActions();
    const generation = publishedActionRef.current.begin();
    publishedPendingActionsRef.current.add(generation);
    setPublishedActionPendingCount(publishedPendingActionsRef.current.size);
    try {
      return await action(generation);
    } finally {
      publishedPendingActionsRef.current.delete(generation);
      if (isExploreMountedRef.current) {
        setPublishedActionPendingCount(publishedPendingActionsRef.current.size);
      }
    }
  }, [cancelPublishedFormulaActions]);

  const handleLoadDocument = useCallback((nextDocument: typeof document) => {
    clearHandoffFailure();
    clearPendingCreatorChange();
    setIsPreviewPlaying(false);
    loadFromDocument(nextDocument);
  }, [clearHandoffFailure, clearPendingCreatorChange, loadFromDocument]);

  // `?draft=` cloud session load: waits for the session probe, then loads
  // the draft and registers its formula assets in memory so the referenced
  // custom formula resolves. The in-flight guard (not the consumed ref)
  // prevents duplicate fires; the consumed ref is set on success so a
  // transient failure stays retryable (review N4).
  const draftLoadInFlightRef = useRef<string | null>(null);
  const attemptDraftLoad = useCallback(
    (draftId: string) => {
      if (draftLoadInFlightRef.current === draftId) return;
      draftLoadInFlightRef.current = draftId;
      void cloudDraft.loadDraft(draftId).then((loaded) => {
        draftLoadInFlightRef.current = null;
        if (!loaded) return;
        draftLoadConsumedRef.current = draftId;
        for (const asset of loaded.formulaAssets) {
          resolveCustomFormula({
            id: asset.id,
            source: asset.source,
            frmSemanticsVersion: asset.frmSemanticsVersion,
          });
        }
        handleLoadDocument(loaded.document);
      });
    },
    [cloudDraft, handleLoadDocument],
  );

  useEffect(() => {
    if (!draftParam) return;
    if (draftLoadConsumedRef.current === draftParam) return;
    if (cloudSessionState.status === 'loading') return;
    if (cloudSessionState.status !== 'authenticated') return;
    attemptDraftLoad(draftParam);
  }, [draftParam, cloudSessionState.status, attemptDraftLoad]);

  // Sign-out / session loss clears the draft identity but never the canvas:
  // the user keeps looking at exactly what they were editing (spec §17).
  useEffect(() => {
    const previous = prevSessionStatusRef.current;
    prevSessionStatusRef.current = cloudSessionState.status;
    if (previous === 'authenticated' && cloudSessionState.status !== 'authenticated') {
      cloudDraft.clearIdentity();
      draftLoadConsumedRef.current = null;
      if (draftParam) pinDraftParam(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudSessionState.status]);


  const getCanvas = useCallback(() => {
    const canvas = canvasElRef.current;
    return canvas?.isConnected &&
      publishedActionPendingCount === 0 &&
      !handoffTargetId && !handoffError &&
      formulaResolution?.success === true &&
      formulaResolution.formulaId === formula &&
      canvas.dataset.renderStatus === 'ready' &&
      canvas.dataset.renderedFormulaId === formula
      ? canvas : null;
  }, [formula, formulaResolution, handoffError, handoffTargetId, publishedActionPendingCount]);

  const outputHint = useOutputHint();
  const artworkActions = useArtworkActions({
    onOutput: outputHint.dismiss,
    document,
    effectiveIterations,
    getCanvas,
    loadDocument: handleLoadDocument,
    cloudDraft,
    onDraftCreated: (created) => pinDraftParam(created.id),
  });

  const offerOutputHint = outputHint.offer;

  const handleJuliaModeChange = useCallback((julia: boolean) => {
    if (julia && !canEditJulia) return;
    if (julia === isJulia) return;
    markCreatorChange('julia');
    updateFormula({ isJulia: julia });
    trackEvent('julia_mode_toggle', { mode: julia ? 'julia' : 'mandelbrot' });
    if (julia) {
      updateBounds({ centerX: 0, centerY: 0, zoom: 0.4, rotation: bounds.rotation });
    } else {
      updateBounds(DEFAULT_FRACTAL_DOCUMENT.scene.bounds);
    }
  }, [
    bounds.rotation,
    canEditJulia,
    isJulia,
    markCreatorChange,
    updateBounds,
    updateFormula,
  ]);

  const handleRotationChange = useCallback((rotation: number) => {
    if (rotation === bounds.rotation) return;
    markCreatorChange('viewport');
    updateBounds({ ...bounds, rotation });
  }, [bounds, markCreatorChange, updateBounds]);

  const handleCanvasPointSelect = useCallback((point: [number, number]) => {
    if (!canEditJulia) return;
    if (isJulia && analyticsValuesEqual(point, juliaC)) return;
    markCreatorChange('julia');
    updateFormula({ juliaC: point, isJulia: true });
    if (pickToastTimerRef.current) clearTimeout(pickToastTimerRef.current);
    setPickToast(
      t('controls.juliaC.picked', {
        re: point[0].toFixed(4),
        im: point[1].toFixed(4),
      })
    );
    pickToastTimerRef.current = setTimeout(() => {
      setPickToast(null);
    }, 2200);
  }, [canEditJulia, isJulia, juliaC, markCreatorChange, t, updateFormula]);

  useEffect(() => {
    isExploreMountedRef.current = true;
    const publishedAction = publishedActionRef.current;
    const publishedRestoreAction = publishedRestoreActionRef.current;
    const publishedSelection = publishedSelectionRef.current;
    const publishedRestore = publishedRestoreRef.current;
    const publishedPendingActions = publishedPendingActionsRef.current;
    return () => {
      isExploreMountedRef.current = false;
      if (pickToastTimerRef.current) clearTimeout(pickToastTimerRef.current);
      publishedPendingActions.clear();
      publishedAction.cancel();
      publishedRestoreAction.cancel();
      publishedSelection.cancel();
      publishedRestore.cancel();
    };
  }, []);

  useEffect(() => {
    if (publishedDescriptor && publishedDescriptor.formulaId !== formula) {
      setPublishedDescriptor(null);
    }
  }, [formula, publishedDescriptor]);

  const handleCanvasReady = useCallback((canvas: HTMLCanvasElement) => {
    canvasElRef.current = canvas;
  }, []);

  const handleCanvasRenderComplete = useCallback((
    attribution: CreatorChangeAttribution | null,
    remixSource: CreatorRemixSource | null,
  ) => {
    if (creatorAnalyticsRef.current!.renderComplete(attribution)) offerOutputHint();
    if (remixSource) {
      creatorAnalyticsRef.current!.completeRenderedRemix(remixSource);
      setPendingRemixCompletion((current) => (
        current?.type === remixSource.type && current.id === remixSource.id
          ? null
          : current
      ));
    }
    if (!attribution) return;
    setRenderAttribution((current) =>
      current?.changeId === attribution.changeId ? null : current
    );
  }, [offerOutputHint]);

  const handleUserBoundsChange = useCallback((nextBounds: typeof bounds) => {
    if (analyticsValuesEqual(nextBounds, bounds)) return;
    markCreatorChange('viewport');
    updateBounds(nextBounds);
  }, [bounds, markCreatorChange, updateBounds]);

  // Handle formula change - reset to formula's default bounds
  const handleFormulaChange = useCallback((newFormula: string) => {
    if (newFormula === formula) return;
    cancelPublishedFormulaActions();
    setPublishedDescriptor(null);
    clearHandoffFailure();
    markCreatorChange('formula');
    selectBuiltInFormula(newFormula);
    trackEvent('change_formula', { formula: newFormula });
  }, [
    cancelPublishedFormulaActions,
    clearHandoffFailure,
    formula,
    markCreatorChange,
    selectBuiltInFormula,
  ]);

  const selectPublishedFormula = useCallback(async (
    formulaId: string,
    beforeApply: PublishedFormulaBeforeApply | undefined,
    options: {
      forceProfile?: boolean;
      source: 'published-library' | 'feeling-lucky' | 'profile-reset' | 'entry-default' | 'artwork-reset';
      bootstrap?: ExploreDefaultFormula;
    },
    generation: number,
  ): Promise<PublishedFormulaSelectionResult> => {
    if (!publishedActionRef.current.isCurrent(generation)) {
      return { ok: false, code: 'selection-superseded' };
    }
    if (
      !options.forceProfile &&
      formulaId === document.formula.formulaId &&
      publishedDescriptor?.formulaId === formulaId &&
      pluginRegistry.getFormula(formulaId)
    ) {
      publishedSelectionRef.current.cancel();
      return { ok: true };
    }

    const clientResult = options.bootstrap ? undefined : await getPublishedFormulaLibraryClient();
    if (!publishedActionRef.current.isCurrent(generation)) {
      return { ok: false, code: 'selection-superseded' };
    }
    if (clientResult && !clientResult.ok) return clientResult;
    const row = options.bootstrap?.row ?? (clientResult?.ok ? clientResult.value.get(formulaId) : undefined);
    const selectionClient = options.bootstrap?.client ?? (clientResult?.ok ? clientResult.value : undefined);
    if (!row || !selectionClient || row.formulaId !== formulaId) {
      return { ok: false, code: 'formula-not-published' };
    }

    return publishedSelectionRef.current.select(
      formulaId,
      selectionClient,
      (artifact) => {
        clearHandoffFailure();
        registerBuiltins({ quiet: true });
        const renderingPlugin = resolveRecoveredPublishedRenderingPluginV1(
          bindPublishedRenderingSourceV1(artifact),
          pluginRegistry.getFormula(row.displayName),
        );
        pluginRegistry.register(renderingPlugin);
        setPublishedDescriptor(artifact.descriptor);
        if (options.source === 'artwork-reset') {
          const next = applyPublishedFormulaProfile(DEFAULT_FRACTAL_DOCUMENT, {
            formulaId,
            formulaParams: getFormulaUniformDefaults(renderingPlugin),
            profile: resolveApplicationPublishedDefaultProfileV1(row),
          });
          const changesRendering = !analyticsValuesEqual(creatorDocumentState(document), creatorDocumentState(next));
          cloudDraft.clearIdentity();
          if (draftParam) pinDraftParam(null);
          handleLoadDocument(next);
          if (changesRendering) markCreatorChange('reset');
          return;
        }
        if (options.source !== 'entry-default') {
          markCreatorChange('formula');
        }
        applyPublishedFormulaSelection({
          formulaId,
          formulaParams: getFormulaUniformDefaults(renderingPlugin),
          profile: resolveApplicationPublishedDefaultProfileV1(row),
        });
        if (options.source === 'entry-default') {
          needsEntryDefaultRef.current = false;
          setEntryDefaultReady(true);
          clearPublishedFormulaSelectionUndo();
        } else {
          trackFormulaSelection(options.source, formulaId);
        }
      },
      beforeApply,
    );
  }, [
    applyPublishedFormulaSelection,
    cloudDraft,
    document,
    draftParam,
    handleLoadDocument,
    pinDraftParam,
    clearPublishedFormulaSelectionUndo,
    clearHandoffFailure,
    markCreatorChange,
    publishedDescriptor,
  ]);
  const selectPublishedFormulaRef = useRef(selectPublishedFormula);
  selectPublishedFormulaRef.current = selectPublishedFormula;

  const handlePublishedFormulaSelect = useCallback((
    formulaId: string,
    beforeApply?: PublishedFormulaBeforeApply,
  ): Promise<PublishedFormulaSelectionResult> => (
    runPublishedFormulaAction((generation) =>
      selectPublishedFormula(formulaId, beforeApply, {
        source: 'published-library',
      }, generation)
    )
  ), [runPublishedFormulaAction, selectPublishedFormula]);

  const handleResetView = useCallback(() => {
    needsEntryDefaultRef.current = false;
    void runPublishedFormulaAction(async (generation) => {
      const bootstrap = entryDefaultBootstrap ?? getExploreDefaultFormula();
      return selectPublishedFormula(bootstrap.row.formulaId, undefined, {
        source: 'artwork-reset', forceProfile: true, bootstrap,
      }, generation);
    }).then(result => {
      if (!result.ok && result.code !== 'selection-superseded') {
        setResetFailed(true);
      }
    }).catch(() => setResetFailed(true));
  }, [entryDefaultBootstrap, runPublishedFormulaAction, selectPublishedFormula]);

  useEffect(() => {
    if (!needsEntryDefaultRef.current || entryDefaultStartedRef.current) return;
    let active = true;
    // Defer ownership until after the Strict Mode setup/cleanup probe.
    queueMicrotask(() => {
      if (!active || !needsEntryDefaultRef.current || entryDefaultStartedRef.current) return;
      entryDefaultStartedRef.current = true;
      const generation = publishedActionRef.current.begin();
      const bootstrap = getExploreDefaultFormula();
      const timeout = setTimeout(() => {
        if (!active || !needsEntryDefaultRef.current || !publishedActionRef.current.isCurrent(generation)) return;
        publishedActionRef.current.cancel();
        publishedSelectionRef.current.cancel();
        setEntryDefaultFailed(true);
      }, 10000);
      void selectPublishedFormulaRef.current(bootstrap.row.formulaId, undefined, {
        source: 'entry-default', bootstrap,
      }, generation).then((result) => {
        clearTimeout(timeout);
        if (!active || !needsEntryDefaultRef.current || !publishedActionRef.current.isCurrent(generation)) return;
        if (result.ok) {
          needsEntryDefaultRef.current = false;
          setEntryDefaultFailed(false);
        } else if (result.code !== 'selection-superseded') {
          setEntryDefaultFailed(true);
        }
      }).catch(() => {
        clearTimeout(timeout);
        if (active && needsEntryDefaultRef.current) setEntryDefaultFailed(true);
      });
    });
    return () => { active = false; };
  }, [entryDefaultRetryRevision]);

  useEffect(() => {
    const currentParams = new URLSearchParams(searchParams.toString());
    const intent = parsePublishedFormulaExploreIntent(currentParams);
    if (intent.status === 'none') return;

    const handoffKey = `${intent.status}:${intent.formulaId}:${
      intent.status === 'valid' ? intent.action : 'invalid'
    }`;
    if (publishedHandoffConsumedRef.current === handoffKey) return;
    publishedHandoffConsumedRef.current = handoffKey;
    const destination = stripPublishedFormulaExploreIntent(locale, currentParams);

    if (intent.status === 'invalid') {
      router.replace(destination, { scroll: false });
      return;
    }

    void handlePublishedFormulaSelect(intent.formulaId).then((result) => {
      if (!isExploreMountedRef.current) return;
      if (!result.ok) {
        setPickToast(t('controls.formula.library.selectionFailed'));
      }
      router.replace(destination, { scroll: false });
    });
  }, [handlePublishedFormulaSelect, locale, router, searchParams, t]);

  const handleFeelingLucky = useCallback((): Promise<PublishedFormulaSelectionResult> => (
    runPublishedFormulaAction(async (generation) => {
      const clientResult = await getPublishedFormulaLibraryClient();
      if (!publishedActionRef.current.isCurrent(generation)) {
        return { ok: false, code: 'selection-superseded' };
      }
      if (!clientResult.ok) return clientResult;
      const row = pickPublishedFormulaLuckyRow(
        clientResult.value.index.rows,
        document.formula.formulaId,
      );
      if (!row) return { ok: false, code: 'formula-not-published' };
      return selectPublishedFormula(row.formulaId, undefined, {
        source: 'feeling-lucky',
      }, generation);
    })
  ), [document.formula.formulaId, runPublishedFormulaAction, selectPublishedFormula]);

  const handlePublishedProfileReset = useCallback((): Promise<PublishedFormulaSelectionResult> => {
    if (!isStandardFormulaIdV1(document.formula.formulaId)) {
      return Promise.resolve({ ok: false, code: 'formula-not-published' });
    }
    return runPublishedFormulaAction((generation) =>
      selectPublishedFormula(document.formula.formulaId, undefined, {
        forceProfile: true,
        source: 'profile-reset',
      }, generation)
    );
  }, [
    document.formula.formulaId,
    runPublishedFormulaAction,
    selectPublishedFormula,
  ]);

  const handleUndoPublishedFormulaSelection = useCallback(() => {
    if (!canUndoPublishedFormulaSelection) return;
    cancelPublishedFormulaActions();
    clearHandoffFailure();
    markCreatorChange('formula');
    undoPublishedFormulaSelection();
    trackFormulaSelection('published-library', null);
  }, [
    cancelPublishedFormulaActions,
    canUndoPublishedFormulaSelection,
    clearHandoffFailure,
    markCreatorChange,
    undoPublishedFormulaSelection,
  ]);

  const handleFormulaParamChange = useCallback((name: string, value: PluginParamValue) => {
    if (analyticsValuesEqual(document.formula.params?.formula?.[name], value)) return;
    markCreatorChange('formula_parameter');
    updateFormula({
      params: {
        formula: {
          ...(document.formula.params?.formula ?? {}),
          [name]: value,
        },
      },
    });
  }, [document.formula.params?.formula, markCreatorChange, updateFormula]);

  const handleCustomFormulaSelect = useCallback((selection: FormulaSelectionRequest) => {
    const targetBounds = selection.experienceHint?.bounds ?? getDefaultBounds(selection.formulaId);
    const coloringPatch = selection.experienceHint?.coloring
      ? { customGradient: null, ...selection.experienceHint.coloring }
      : null;
    const coloringChanges = coloringPatch
      ? Object.entries(coloringPatch).some(([key, value]) => !analyticsValuesEqual(
          document.coloring[key as keyof typeof document.coloring],
          value,
        ))
      : false;
    if (
      selection.formulaId === document.formula.formulaId &&
      analyticsValuesEqual(targetBounds, bounds) &&
      !coloringChanges
    ) return;
    cancelPublishedFormulaActions();
    clearPublishedFormulaSelectionUndo();
    setPublishedDescriptor(null);
    clearHandoffFailure();
    const plugin = pluginRegistry.getFormula(selection.formulaId);
    markCreatorChange('formula');
    updateFormula({
      formulaId: selection.formulaId,
      // Seed descriptor defaults only when SWITCHING formulas — a re-select
      // of the same formula must not clobber the user's edits (Codex 5f
      // round-1).
      ...(selection.formulaId === document.formula.formulaId
        ? {}
        : { params: { formula: plugin ? getFormulaUniformDefaults(plugin) : {} } }),
    });

    updateBounds(targetBounds);

    if (selection.experienceHint?.coloring) {
      updateColoring({
        customGradient: null,
        ...selection.experienceHint.coloring,
      });
    }
  }, [
    cancelPublishedFormulaActions,
    clearHandoffFailure,
    clearPublishedFormulaSelectionUndo,
    bounds,
    document,
    markCreatorChange,
    updateBounds,
    updateColoring,
    updateFormula,
  ]);

  // Handle transform change
  const handleTransformChange = useCallback((newTransform: string) => {
    if (newTransform === transformId) return;
    markCreatorChange('transform');
    updateTransform({ transformId: newTransform });
  }, [markCreatorChange, transformId, updateTransform]);

  const handleTransformParamChange = useCallback((name: string, value: number) => {
    if (analyticsValuesEqual(document.transform.params?.transform?.[name], value)) return;
    markCreatorChange('transform');
    updateTransform({
      params: {
        transform: {
          ...(document.transform.params?.transform ?? {}),
          [name]: value,
        },
      },
    });
  }, [document.transform.params?.transform, markCreatorChange, updateTransform]);

  const handleTransformParamsChange = useCallback((params: PluginParamRecord) => {
    const current = document.transform.params?.transform ?? {};
    if (Object.entries(params).every(([key, value]) => (
      analyticsValuesEqual(current[key], value)
    ))) return;
    markCreatorChange('transform');
    updateTransform({
      params: {
        transform: {
          ...(document.transform.params?.transform ?? {}),
          ...params,
        },
      },
    });
  }, [document.transform.params?.transform, markCreatorChange, updateTransform]);

  const handleJuliaCChange = useCallback((value: [number, number]) => {
    if (analyticsValuesEqual(value, juliaC)) return;
    markCreatorChange('julia');
    updateFormula({ juliaC: value });
  }, [juliaC, markCreatorChange, updateFormula]);

  const handlePaletteChange = useCallback((paletteIndex: number) => {
    if (paletteIndex === runtimeParams.paletteIndex) return;
    markCreatorChange('coloring');
    updateColoring({ paletteIndex });
  }, [markCreatorChange, runtimeParams.paletteIndex, updateColoring]);

  const handleOutsideColoringChange = useCallback((outsideColoringId: typeof outsideColoring) => {
    if (outsideColoringId === outsideColoring) return;
    markCreatorChange('coloring');
    updateColoring({ outsideColoringId });
  }, [markCreatorChange, outsideColoring, updateColoring]);

  const handleInsideColoringChange = useCallback((insideColoringId: typeof insideColoring) => {
    if (insideColoringId === insideColoring) return;
    markCreatorChange('coloring');
    updateColoring({ insideColoringId });
  }, [insideColoring, markCreatorChange, updateColoring]);

  const handleOrbitTrapChange = useCallback((nextOrbitTrap: typeof orbitTrap) => {
    if (analyticsValuesEqual(nextOrbitTrap, orbitTrap)) return;
    markCreatorChange('coloring');
    updateColoring({ orbitTrap: nextOrbitTrap });
  }, [markCreatorChange, orbitTrap, updateColoring]);

  const handleGradientChange = useCallback((nextGradient: typeof customGradient) => {
    if (analyticsValuesEqual(nextGradient, customGradient)) return;
    markCreatorChange('coloring');
    updateColoring({ customGradient: nextGradient });
  }, [customGradient, markCreatorChange, updateColoring]);

  const handleIterationsChange = useCallback((maxIterations: number) => {
    if (maxIterations === runtimeParams.maxIterations) return;
    markCreatorChange('render_quality');
    updateRender({ maxIterations });
  }, [markCreatorChange, runtimeParams.maxIterations, updateRender]);

  const handleUseSSAAChange = useCallback((useSSAA: boolean) => {
    if (useSSAA === runtimeParams.useSSAA) return;
    markCreatorChange('render_quality');
    updateRender({ useSSAA });
  }, [markCreatorChange, runtimeParams.useSSAA, updateRender]);

  const handleAdaptiveIterationsChange = useCallback((adaptiveIterations: boolean) => {
    if (adaptiveIterations === runtimeParams.adaptiveIterations) return;
    markCreatorChange('render_quality');
    updateRender({ adaptiveIterations });
  }, [markCreatorChange, runtimeParams.adaptiveIterations, updateRender]);

  const handleLightingChange = useCallback((nextLighting: typeof lighting) => {
    if (analyticsValuesEqual(nextLighting, lighting)) return;
    markCreatorChange('coloring');
    updateColoring({ lighting: nextLighting });
  }, [lighting, markCreatorChange, updateColoring]);

  const handleKeyframesChange = useCallback((nextKeyframes: typeof keyframes) => {
    if (analyticsValuesEqual(nextKeyframes, keyframes)) return;
    markCreatorChange('keyframe');
    if (nextKeyframes.length > keyframes.length) {
      trackEvent('add_keyframe', { count: nextKeyframes.length });
    }
    updateAnimation({ viewKeyframes: nextKeyframes });
  }, [keyframes, markCreatorChange, updateAnimation]);

  const handleAnimationSpeedChange = useCallback((speed: AnimationPlaybackSpeed) => {
    if (speed === animationSpeed) return;
    markCreatorChange('keyframe');
    updateAnimation({ speed });
  }, [animationSpeed, markCreatorChange, updateAnimation]);

  const activeResolution = handoffError ?? formulaResolution;
  const isHandoffPending = Boolean(handoffTargetId);
  const formulaResolutionMatches =
    !handoffError &&
    !isHandoffPending &&
    formulaResolution?.formulaId === formula;
  const isFormulaReady =
    !handoffError && formulaResolutionMatches && formulaResolution?.success === true;
  // Renderer pipeline version (spec §7): custom-formula resolution carries
  // the same explicit semantics version used by the compiler. Built-ins keep
  // the document's stored pipeline version (historical default 1).
  const explorePipelineVersion: 1 | 2 = resolveRendererPipelineVersion(
    isFormulaReady && formulaResolution?.success === true
      ? formulaResolution.frmSemanticsVersion
      : undefined,
    document.coloring.pipelineVersion,
  );
  let formulaResolutionMessage = t('formula.resolution.loading');

  if (
    !isHandoffPending &&
    activeResolution &&
    !activeResolution.success
  ) {
    switch (activeResolution.code) {
      case 'formula-not-found':
        formulaResolutionMessage = isStandardFormulaIdV1(activeResolution.formulaId)
          ? publishedRestoreFailed === activeResolution.formulaId
            ? t('formula.resolution.unavailable', { formula: activeResolution.formulaId })
            : t('formula.resolution.loading')
          : t('formula.resolution.notFound', { formula: activeResolution.formulaId });
        break;
      case 'storage-invalid':
        formulaResolutionMessage = t('formula.resolution.storageInvalid');
        break;
      case 'builtin-id-conflict':
        formulaResolutionMessage = t('formula.resolution.idConflict', {
          formula: activeResolution.formulaId,
        });
        break;
      case 'compile-failed':
        formulaResolutionMessage = t('formula.resolution.compileFailed', {
          formula: activeResolution.formulaId,
        });
        break;
      case 'builtin-unavailable':
      case 'registration-failed':
        formulaResolutionMessage = t('formula.resolution.unavailable', {
          formula: activeResolution.formulaId,
        });
        break;
    }
  }
  const initialDefaultFailed = entryDefaultFailed && needsEntryDefaultRef.current;
  if (initialDefaultFailed) formulaResolutionMessage = t('formula.library.selectionFailed');

  return (
    <div
      className={`relative flex flex-col overflow-hidden ${workspaceFullscreen ? 'h-dvh' : 'h-[calc(100dvh-3rem)]'}`}
      data-formula-id={document.formula.formulaId}
      data-inspector-collapsed={inspectorCollapsed}
      data-testid="explore-root"
    >
      <div
        className={`explore-canvas-stage relative bg-black lg:absolute lg:inset-0 ${inspectorCollapsed ? 'min-h-0 flex-1' : 'h-1/2 min-h-0 shrink-0 lg:h-auto'}`}
        style={posterImage ? {
          backgroundImage: `url("${posterImage}")`,
          backgroundPosition: 'center',
          backgroundSize: 'cover',
        } : undefined}
      >
        {/* Cloud draft session states (spec §17): loading shows an honest
            shell; failures never fake a default canvas. The shell only
            covers windows where a load can actually happen (session
            probing or an authenticated fetch in flight) — a resolved
            anonymous/unavailable session shows guidance instead of a
            permanent spinner (review blocking). */}
        {resetFailed && (
          <div role="alert" className="absolute bottom-3 left-3 z-30 max-w-sm rounded-md border border-amber-400/40 bg-amber-950/85 px-3 py-2 text-xs text-amber-100">
            {t('formula.library.selectionFailed')}
          </div>
        )}
        {(cloudDraft.loadState === 'loading' ||
          (draftParam !== null &&
            cloudDraft.identity === null &&
            cloudDraft.loadState !== 'not_found' &&
            cloudDraft.loadState !== 'unavailable' &&
            (cloudSessionState.status === 'loading' ||
              cloudSessionState.status === 'authenticated'))) && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 text-sm text-neutral-200 backdrop-blur-sm" role="status">
            {t('draft.loading')}
          </div>
        )}
        {draftParam !== null &&
          cloudDraft.identity === null &&
          (cloudSessionState.status === 'anonymous' ||
            cloudSessionState.status === 'unavailable') && (
          <div className="absolute left-3 top-3 z-30 max-w-sm rounded-md border border-white/20 bg-black/75 px-3 py-2 text-xs text-neutral-100 shadow-lg backdrop-blur-md" role="status">
            {cloudSessionState.status === 'anonymous' ? (
              <>
                {t('draft.signInToOpen')}{' '}
                <button
                  type="button"
                  onClick={() => openSignIn()}
                  className="underline underline-offset-2 hover:text-white"
                >
                  {t('draft.signIn')}
                </button>
              </>
            ) : (
              t('draft.unavailable')
            )}
          </div>
        )}
        {(cloudDraft.loadState === 'not_found' || cloudDraft.loadState === 'unavailable') && (
          <div className="absolute left-3 top-3 z-30 max-w-sm rounded-md border border-amber-400/40 bg-amber-950/85 px-3 py-2 text-xs text-amber-100 shadow-lg backdrop-blur-md" role="alert">
            {cloudDraft.loadState === 'not_found' ? t('draft.notFound') : t('draft.unavailable')}
            {cloudDraft.loadState === 'unavailable' && draftParam && (
              <button
                type="button"
                onClick={() => attemptDraftLoad(draftParam)}
                className="ml-2 underline underline-offset-2 hover:text-white"
              >
                {t('draft.retry')}
              </button>
            )}
          </div>
        )}
        {cloudDraft.identity && cloudDraft.draftTitle && cloudDraft.loadState === 'ready' && (
          <div className="absolute left-3 top-3 z-20 rounded-md border border-white/15 bg-black/55 px-2.5 py-1 text-xs text-neutral-200 backdrop-blur-md">
            {cloudDraft.draftTitle}
          </div>
        )}
        {!isPreviewPlaying && (
          <ExploreWorkerFractalCanvas
            renderEnabled={isFormulaReady && publishedActionPendingCount === 0}
            onFrameReadyChange={setIsFrameReady}
            paletteIndex={paletteIndex}
            maxIterations={effectiveIterations}
            bounds={bounds}
            isJulia={isJulia}
            juliaC={juliaC}
            power={power}
            formula={formula}
            outsideColoring={outsideColoring}
            insideColoring={insideColoring}
            orbitTrap={orbitTrap}
            transformId={transformId}
            pluginParams={pluginParams}
            useSSAA={useSSAA}
            adaptiveIterations={adaptiveIterations}
            pipelineVersion={explorePipelineVersion}
            lighting={lighting}
            customGradient={customGradient}
            onBoundsChange={handleUserBoundsChange}
            onPointSelect={
              isJulia || !canEditJulia ? undefined : handleCanvasPointSelect
            }
            onCanvasReady={handleCanvasReady}
            renderAttribution={renderAttribution}
            renderRemixSource={pendingRemixCompletion}
            onRenderComplete={handleCanvasRenderComplete}
          />
        )}
        {isFormulaReady && isPreviewPlaying && (
          <AnimatedFractalCanvas
            params={{
              maxIterations: effectiveIterations,
              paletteIndex,
              bounds,
              isJulia,
              juliaC,
              power,
              formula,
              outsideColoring,
              insideColoring,
              orbitTrap,
              transformId,
              pluginParams,
              useSSAA: false,
              adaptiveIterations,
              pipelineVersion: explorePipelineVersion,
              lighting,
              customGradient,
            }}
            keyframes={keyframes}
            speed={animationSpeed}
          />
        )}
        {!isFormulaReady && (
          <div role={initialDefaultFailed ? 'alert' : 'status'} className="absolute bottom-3 left-3 right-3 flex justify-center rounded-md bg-neutral-950/85 p-3 text-center text-neutral-200">
            <div className="max-w-md">
              {(initialDefaultFailed || (activeResolution && !activeResolution.success)) && (
                <AlertTriangle className="mx-auto mb-3 h-6 w-6 text-amber-400" />
              )}
              <p>{formulaResolutionMessage}</p>
              {initialDefaultFailed && (
                <button type="button" className="mt-2 underline underline-offset-2" onClick={() => {
                  entryDefaultStartedRef.current = false;
                  setEntryDefaultFailed(false);
                  setEntryDefaultRetryRevision((revision) => revision + 1);
                }}>{t('draft.retry')}</button>
              )}
              {publishedRestoreFailed === formula && isStandardFormulaIdV1(formula) && (
                <button type="button" className="mt-2 underline underline-offset-2" onClick={() => {
                  resetPublishedFormulaLibraryClient();
                  setPublishedRestoreFailed(null);
                  setPublishedRestoreRevision((revision) => revision + 1);
                }}>{t('draft.retry')}</button>
              )}
            </div>
          </div>
        )}
        {pickToast && (
          <div className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/20 bg-black/70 px-3 py-1.5 text-xs font-mono text-white shadow-sm backdrop-blur-sm">
            {pickToast}
          </div>
        )}
        <ArtworkActions
          outputHint={outputHint}
          toolbarTarget={artworkToolbarTarget}
          getCanvas={getCanvas}
          onCancelImage={artworkActions.cancelImage}
          frameReady={isFormulaReady && publishedActionPendingCount === 0 && !isPreviewPlaying && isFrameReady}
          status={artworkActions.status}
          cloudPhase={artworkActions.cloudPhase}
          defaultSaveName={cloudDraft.draftTitle ?? 'Untitled'}
          onClearStatus={artworkActions.clearStatus}
          onSave={async (name) => getCanvas() ? artworkActions.save(name) : false}
          onDownload={artworkActions.download}
          onImport={artworkActions.importFile}
          onPreview={artworkActions.previewImage}
          onExport={artworkActions.exportImage}
          onExportAnimation={artworkActions.exportAnimation}
          onProbeAnimation={artworkActions.probeAnimation}
          animationAvailable={keyframes.length >= 2}
          animationSpeed={animationSpeed}
          animationDuration={animationDuration}
          onReset={handleResetView}
          onConflictReload={() => {
            // Reload discards the in-memory edits that conflicted — confirm
            // first (review N3), and guard against double-fire (N2).
            if (conflictBusy) return;
            if (!window.confirm(t('artworkActions.conflict.discardConfirm'))) return;
            setConflictBusy(true);
            void cloudDraft.reloadConflictDraft().then((loaded) => {
              setConflictBusy(false);
              if (!loaded) return;
              for (const asset of loaded.formulaAssets) {
                resolveCustomFormula({
                  id: asset.id,
                  source: asset.source,
                  frmSemanticsVersion: asset.frmSemanticsVersion,
                });
              }
              handleLoadDocument(loaded.document);
              artworkActions.clearStatus();
              artworkActions.resetCloudPhase();
            });
          }}
          onConflictSaveAsNew={() => {
            const canvas = getCanvas();
            if (conflictBusy || !canvas) return;
            setConflictBusy(true);
            const name = cloudDraft.draftTitle ?? 'Untitled';
            void cloudDraft
              .saveAsNewDraft({
                name,
                document,
                thumbnail: captureThumbnail(canvas),
                formulaAssets: readEffectiveFormulaAssets(document.formula.formulaId),
              })
              .then((result) => {
                setConflictBusy(false);
                if (result.ok) {
                  pinDraftParam(result.identity.id);
                  artworkActions.clearStatus();
                  artworkActions.resetCloudPhase();
                }
              });
          }}
          conflictBusy={conflictBusy}
        />

        {!inspectorCollapsed && (
          <button
            type="button"
            className="absolute z-10 flex size-11 touch-manipulation items-center justify-center text-white focus-visible:outline-2 focus-visible:outline-white"
            style={{
              bottom: 'max(0.75rem, calc(env(safe-area-inset-bottom) + 0.25rem))',
              right: 'max(0.75rem, calc(env(safe-area-inset-right) + 0.25rem))',
            }}
            onClick={enterWorkspaceFullscreen}
            aria-label={t('controls.hide')}
            aria-expanded="true"
            aria-controls="explore-inspector-body"
          >
            <span className="flex size-9 items-center justify-center rounded-full bg-black/60 shadow-lg">
              <Maximize2 aria-hidden className="size-5" />
            </span>
          </button>
        )}

      </div>

      {inspectorCollapsed && (
        <button
          type="button"
          data-testid="explore-controls-restore"
          className="absolute z-30 flex size-11 touch-manipulation items-center justify-center text-white focus-visible:outline-2 focus-visible:outline-white"
          style={{
            bottom: 'max(0.75rem, calc(env(safe-area-inset-bottom) + 0.25rem))',
            right: 'max(0.75rem, calc(env(safe-area-inset-right) + 0.25rem))',
          }}
          onPointerDown={(event) => {
            if (event.pointerType !== 'mouse') exitWorkspaceFullscreen();
          }}
          onClick={exitWorkspaceFullscreen}
          aria-label={t('controls.show')}
          aria-expanded="false"
          aria-controls="explore-inspector-body"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-black/60 shadow-lg">
            <Minimize2 aria-hidden className="size-5" />
          </span>
        </button>
      )}

      <ExploreInspector
        collapsed={inspectorCollapsed}
        getProjectedArtworkHref={getProjectedArtworkHref}
        summary={<PositionSummaryPanel bounds={bounds} />}
        onToolbarMount={setArtworkToolbarTarget}
      >

          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-0 w-full flex-1">
            <TabsList className="w-full shrink-0" onFocusCapture={event => {
              (event.target as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}>
              <TabsTrigger value="formula">{t('tabs.formula')}</TabsTrigger>
              <TabsTrigger value="coloring">{t('tabs.coloring')}</TabsTrigger>
              <TabsTrigger value="transform">{t('tabs.transform')}</TabsTrigger>
              <TabsTrigger value="render">{t('tabs.render')}</TabsTrigger>
              <TabsTrigger value="animation">{t('tabs.animation')}</TabsTrigger>
            </TabsList>
            
            <TabsContent forceMount value="formula" className="mt-0 min-h-0 space-y-2 overflow-y-auto overscroll-contain data-[state=inactive]:hidden">
              <FormulaPanel
                deferPublishedLibraryLoad={initialEmptyEntryRef.current && (
                  !isStandardFormulaIdV1(formula) || formula === entryDefaultBootstrap?.row.formulaId
                )}
                publishedDefaultBootstrap={entryDefaultBootstrap}
                isJulia={isJulia}
                juliaC={juliaC}
                currentBounds={bounds}
                pluginParams={document.formula.params?.formula}
                onJuliaModeChange={handleJuliaModeChange}
                onJuliaCChange={handleJuliaCChange}
                currentFormula={formula}
                publishedDescriptor={publishedDescriptor}
                onFormulaChange={handleFormulaChange}
                onPublishedFormulaSelect={handlePublishedFormulaSelect}
                onPublishedFormulaCancel={cancelPublishedFormulaActions}
                onFeelingLucky={handleFeelingLucky}
                onPublishedProfileReset={handlePublishedProfileReset}
                canResetPublishedProfile={publishedDescriptor?.formulaId === formula}
                canUndoPublishedFormulaSelection={canUndoPublishedFormulaSelection}
                onUndoPublishedFormulaSelection={handleUndoPublishedFormulaSelection}
                onFormulaParamChange={handleFormulaParamChange}
                onCustomFormulaSelect={handleCustomFormulaSelect}
              />
            </TabsContent>

            <TabsContent forceMount value="coloring" className="mt-0 min-h-0 space-y-3 overflow-y-auto overscroll-contain data-[state=inactive]:hidden">
              <ColoringPanel
                paletteIndex={paletteIndex}
                outsideColoring={outsideColoring}
                insideColoring={insideColoring}
                orbitTrap={orbitTrap}
                customGradient={customGradient}
                effectiveSmoothMethod={resolveEffectiveSmoothMethod(
                  pluginRegistry.getFormula(formula) ?? {},
                )}
                onPaletteChange={handlePaletteChange}
                onOutsideColoringChange={handleOutsideColoringChange}
                onInsideColoringChange={handleInsideColoringChange}
                onOrbitTrapChange={handleOrbitTrapChange}
                onGradientChange={handleGradientChange}
              />
            </TabsContent>

            <TabsContent forceMount value="transform" className="mt-0 min-h-0 space-y-3 overflow-y-auto overscroll-contain data-[state=inactive]:hidden">
              <TransformPanel
                transformId={transformId}
                bounds={bounds}
                pluginParams={pluginParams}
                onTransformChange={handleTransformChange}
                onRotationChange={handleRotationChange}
                onTransformParamChange={handleTransformParamChange}
                onTransformParamsChange={handleTransformParamsChange}
              />
            </TabsContent>

            <TabsContent forceMount value="render" className="mt-0 min-h-0 space-y-3 overflow-y-auto overscroll-contain data-[state=inactive]:hidden">
              <RenderPanel
                maxIterations={maxIterations}
                useSSAA={useSSAA}
                adaptiveIterations={adaptiveIterations}
                lighting={lighting}
                onIterationsChange={handleIterationsChange}
                onUseSSAAChange={handleUseSSAAChange}
                onAdaptiveIterationsChange={handleAdaptiveIterationsChange}
                onLightingChange={handleLightingChange}
              />
            </TabsContent>

            <TabsContent forceMount value="animation" className="mt-0 min-h-0 space-y-3 overflow-y-auto overscroll-contain data-[state=inactive]:hidden">
              <AnimationPanel
                keyframes={keyframes}
                bounds={bounds}
                onKeyframesChange={handleKeyframesChange}
                onPreviewToggle={setIsPreviewPlaying}
                isPreviewPlaying={isPreviewPlaying}
                speed={animationSpeed}
                onSpeedChange={handleAnimationSpeedChange}
                onBoundsChange={handleUserBoundsChange}
              />
            </TabsContent>
          </Tabs>
      </ExploreInspector>
    </div>
  );
}

export default ExploreClient;
