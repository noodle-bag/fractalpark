'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { startExportAttempt } from '@/lib/export-analytics';
import { trackEvent } from '@/components/analytics/PageViewTracker';
import { useCloudSession } from '@/components/cloud/CloudSessionProvider';
import type { FractalDocument } from '@/engine/document';
import { buildTimeline, totalDuration } from '@/engine/animation/interpolate';
import { normalizeAnimationPlaybackSpeed } from '@/engine/animation/playback';
import type {
  AnimationExportCapability,
  AnimationExportWorkspaceSubmission,
  ImageExportWorkspaceSubmission,
} from '@/components/fractal/MediaExportWorkspace';
import type { AnimationFramePipelineProgress } from '@/lib/media-export-animation';
import type { CloudDraftIdentity } from '@/hooks/useCloudDraftSession';
import {
  getArtworkAnalyticsContext,
  getProjectFileSizeBucket,
} from '@/lib/artwork-analytics';
import { captureThumbnail } from '@/lib/capture-thumbnail';
import {
  readEffectiveFormulaAssets,
  readSessionFormulaAssets,
  resolveCustomFormula,
} from '@/lib/formula-resolver';
import {
  canvasViewport,
  isMediaExportErrorCode,
  createMediaExportRequest,
  getMediaExportPreviewDimensions,
  preflightMediaExportRequest,
  resolveMediaExportVideoBitrate,
  type AnimationExportRequest,
  type ImageExportRequest,
  type MediaExportErrorCode,
} from '@/lib/media-export';
import {
  exportImageBlob,
  handoffMediaExportDownload,
  ImageRenderError,
} from '@/lib/media-export-image';
import {
  FRACTAL_PROJECT_FILE_MAX_BYTES,
  createFractalDocumentEnvelope,
  createFractalProjectFilename,
  downloadFractalProjectFile,
  parseFractalProjectJson,
  prepareFractalProjectImport,
  serializeFractalProject,
  type FractalProjectErrorCode,
  type LocalFormulaAsset,
} from '@/lib/fractal-file';


export type ArtworkOperation = 'save' | 'download' | 'import' | 'export';
export type ArtworkActionErrorCode =
  | FractalProjectErrorCode
  | 'future-document'
  | 'save-failed'
  | 'cloud-unavailable'
  | 'download-failed'
  | 'export-failed';

export type CloudSyncPhase =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'failed'
  | 'conflict'
  | 'quota'
  | 'offline'
  | 'session-expired';

export type ArtworkActionStatus = (
  | { phase: 'idle' }
  | { phase: 'canceled'; operation: 'export' }
  | { phase: 'pending'; operation: ArtworkOperation }
  | { phase: 'success'; operation: ArtworkOperation }
  | { phase: 'error'; operation: ArtworkOperation; code: ArtworkActionErrorCode }
) & { quick?: { width: number; height: number }; mediaError?: MediaExportErrorCode };

interface SaveInput {
  name: string;
  document: FractalDocument;
  thumbnail: string;
  formulaAssets: LocalFormulaAsset[];
}

/** Cloud-draft save surface owned by useCloudDraftSession (spec §17). */
export interface CloudDraftSaveSurface {
  identity: CloudDraftIdentity | null;
  saveDraft: (
    input: SaveInput,
  ) => Promise<
    | { ok: true; identity: CloudDraftIdentity }
    | {
        ok: false;
        phase:
          | 'failed'
          | 'conflict'
          | 'quota'
          | 'offline'
          | 'session_expired'
          | 'idle'
          | 'saving'
          | 'saved';
      }
  >;
  savePhase:
    | 'idle'
    | 'saving'
    | 'saved'
    | 'conflict'
    | 'quota'
    | 'offline'
    | 'session_expired'
    | 'failed';
}

interface UseArtworkActionsOptions {
  onOutput?: () => void;
  document: FractalDocument;
  effectiveIterations: number;
  getCanvas: () => HTMLCanvasElement | null;
  loadDocument: (document: FractalDocument) => void;
  /** Cloud-authoritative save surface; save writes the draft and nothing else. */
  cloudDraft: CloudDraftSaveSurface;
  /** Called after a brand-new draft is created so the owner can pin `?draft=`. */
  onDraftCreated?: (identity: CloudDraftIdentity) => void;
}

export function useArtworkActions({
  document,
  effectiveIterations,
  getCanvas,
  loadDocument,
  cloudDraft,
  onDraftCreated,
  onOutput,
}: UseArtworkActionsOptions) {
  const [status, setStatus] = useState<ArtworkActionStatus>({ phase: 'idle' });
  const [cloudPhase, setCloudPhase] = useState<CloudSyncPhase>('idle');
  const imageJob = useRef<{
    controller: AbortController;
    finish: ReturnType<typeof startExportAttempt>;
  } | null>(null);

  const pendingRef = useRef(false);
  const { state: cloudSession, openSignIn } = useCloudSession();

  const begin = useCallback((operation: ArtworkOperation) => {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setStatus({ phase: 'pending', operation });
    return true;
  }, []);

  const succeed = useCallback((operation: ArtworkOperation) => {
    pendingRef.current = false;
    setStatus({ phase: 'success', operation });
    if (operation !== 'import') onOutput?.();
  }, [onOutput]);

  const fail = useCallback((operation: ArtworkOperation, code: ArtworkActionErrorCode) => {
    pendingRef.current = false;
    setStatus({ phase: 'error', operation, code });
  }, []);

  const clearStatus = useCallback(() => {
    if (pendingRef.current) return;
    setStatus({ phase: 'idle' });
  }, []);

  const resetCloudPhase = useCallback(() => setCloudPhase('idle'), []);

  const save = useCallback(async (name: string) => {
    if (!begin('save')) return false;
    setCloudPhase('idle');

    // Freeze the write at click time (DEC-0416-04): the envelope, title,
    // and thumbnail are captured now; an OTP round-trip or a retry later
    // reuses exactly these bytes, never a silently newer canvas.
    const canvas = getCanvas();
    const thumbnail = canvas ? captureThumbnail(canvas) : '';
    const input: SaveInput = {
      name,
      document,
      thumbnail,
      formulaAssets: readEffectiveFormulaAssets(document.formula.formulaId),
    };

    const execute = async (): Promise<boolean> => {
      setCloudPhase('syncing');
      const hadIdentity = cloudDraft.identity !== null;
      const result = await cloudDraft.saveDraft(input);
      if (result.ok) {
        setCloudPhase('synced');
        trackEvent('save_fractal', {
          ...getArtworkAnalyticsContext(document),
        });
        if (!hadIdentity) onDraftCreated?.(result.identity);
        succeed('save');
        return true;
      } else {
        // Mirror the phase the hook actually landed on — returned, not read
        // from render-time state (first-conflict classification bug, review).
        switch (result.phase) {
          case 'conflict':
            setCloudPhase('conflict');
            break;
          case 'quota':
            setCloudPhase('quota');
            break;
          case 'offline':
            setCloudPhase('offline');
            break;
          case 'session_expired':
            setCloudPhase('session-expired');
            break;
          default:
            setCloudPhase('failed');
        }
        fail('save', 'save-failed');
        return false;
      }
    };

    if (cloudSession.status === 'authenticated') {
      return execute();
    }
    if (cloudSession.status === 'anonymous') {
      // Single intent, React memory only: after OTP the exact frozen write
      // resumes. Returning true closes the name dialog; the OTP dialog
      // becomes the pending UI.
      pendingRef.current = false;
      setStatus({ phase: 'idle' });
      openSignIn(() => {
        void execute();
      });
      return true;
    }
    // unavailable / disabled / loading: never fake success, never fall back
    // to a local copy (spec §17 sole persistence).
    fail('save', 'cloud-unavailable');
    return false;
  }, [begin, cloudDraft, cloudSession.status, document, fail, getCanvas, onDraftCreated, openSignIn, succeed]);

  const download = useCallback(async () => {
    if (!begin('download')) return false;
    try {
      const envelope = await createFractalDocumentEnvelope(document, readEffectiveFormulaAssets(document.formula.formulaId));
      if (!envelope.success) {
        fail('download', envelope.errors[0]?.code ?? 'download-failed');
        return false;
      }
      const serialized = serializeFractalProject(envelope.value);
      if (!serialized.success) {
        fail('download', serialized.errors[0]?.code ?? 'download-failed');
        return false;
      }
      downloadFractalProjectFile(
        serialized.value,
        createFractalProjectFilename(document.metadata?.name)
      );
      trackEvent('project_download', {
        file_size_bucket: getProjectFileSizeBucket(
          new TextEncoder().encode(serialized.value).byteLength
        ),
        ...getArtworkAnalyticsContext(document),
      });
      succeed('download');
      return true;
    } catch {
      fail('download', 'download-failed');
      return false;
    }
  }, [begin, document, fail, succeed]);

  const importFile = useCallback(async (file: File) => {
    if (!begin('import')) return false;
    try {
      if (file.size > FRACTAL_PROJECT_FILE_MAX_BYTES) {
        fail('import', 'file-too-large');
        trackEvent('project_import_failed', {
          error_code: 'file-too-large',
          file_size_bucket: getProjectFileSizeBucket(file.size),
          ...getArtworkAnalyticsContext(document),
        });
        return false;
      }
      const parsed = parseFractalProjectJson(await file.text());
      if (!parsed.success) {
        const code = parsed.errors[0]?.code ?? 'invalid-envelope';
        fail('import', code);
        trackEvent('project_import_failed', {
          error_code: code,
          file_size_bucket: getProjectFileSizeBucket(file.size),
          ...getArtworkAnalyticsContext(document),
        });
        return false;
      }
      if (parsed.value.mode === 'readonly-future') {
        fail('import', 'future-document');
        trackEvent('project_import_failed', {
          error_code: 'future-document',
          file_size_bucket: getProjectFileSizeBucket(file.size),
          ...getArtworkAnalyticsContext(document),
        });
        return false;
      }
      // Prepare the complete transaction before registering a formula or
      // replacing the current document. This rejects missing sources, hash
      // mismatches, compile failures, and reference conflicts atomically.
      const prepared = await prepareFractalProjectImport(
        parsed.value.envelope,
        readSessionFormulaAssets(),
      );
      if (!prepared.success) {
        const code = prepared.errors[0]?.code ?? 'invalid-envelope';
        fail('import', code);
        trackEvent('project_import_failed', {
          error_code: code,
          file_size_bucket: getProjectFileSizeBucket(file.size),
          ...getArtworkAnalyticsContext(document),
        });
        return false;
      }
      // Transient import (v0.4.16): prepared formula assets register in
      // memory for this session only; no browser-persisted formula store is
      // mutated. Preparation has already compiled every asset register:false.
      for (const asset of prepared.value.formulasToAdd) {
        const resolved = resolveCustomFormula({
          id: asset.id,
          source: asset.source,
          frmSemanticsVersion: asset.frmSemanticsVersion,
        });
        if (!resolved.success) {
          fail('import', 'asset-compile-failed');
          return false;
        }
      }
      trackEvent('project_import', {
        custom_formula_count: parsed.value.envelope.assets?.formulas?.length ?? 0,
        file_size_bucket: getProjectFileSizeBucket(file.size),
        ...getArtworkAnalyticsContext(prepared.value.document),
      });
      loadDocument(prepared.value.document);
      succeed('import');
      return true;
    } catch {
      fail('import', 'invalid-envelope');
      trackEvent('project_import_failed', {
        error_code: 'invalid-envelope',
        file_size_bucket: getProjectFileSizeBucket(file.size),
        ...getArtworkAnalyticsContext(document),
      });
      return false;
    }
  }, [begin, document, fail, loadDocument, succeed]);

  const createImageRequest = useCallback((
    submission: ImageExportWorkspaceSubmission,
    preview: boolean,
  ): ImageExportRequest | null => {
    const canvas = getCanvas();
    if (!canvas) return null;
    const dimensions = preview
      ? getMediaExportPreviewDimensions(submission.width, submission.height)
      : { width: submission.width, height: submission.height };
    const exportDocument: FractalDocument = {
      ...document,
      render: { ...document.render, maxIterations: effectiveIterations },
    };
    const request = createMediaExportRequest({
      ...submission,
      ...dimensions,
      kind: 'image',
      document: exportDocument,
      formulaAssets: readEffectiveFormulaAssets(document.formula.formulaId),
      sourceViewport: canvasViewport(canvas),
      createdAt: Date.now(),
    });
    if (!request.ok || request.value.kind !== 'image') return null;
    const preflight = preflightMediaExportRequest(request.value, { qualified: true });
    return preflight.ok ? request.value : null;
  }, [document, effectiveIterations, getCanvas]);

  const previewImage = useCallback(async (
    submission: ImageExportWorkspaceSubmission,
    signal: AbortSignal,
  ) => {
    const request = createImageRequest(submission, true);
    if (!request) throw new Error('preview-unavailable');
    return exportImageBlob(request, signal);
  }, [createImageRequest]);

  const abortImage = useCallback(() => {
    const job = imageJob.current;
    if (!job) return false;
    imageJob.current = null;
    pendingRef.current = false;
    job.controller.abort();
    job.finish('canceled');
    return true;
  }, []);

  useEffect(() => () => { abortImage(); }, [abortImage]);

  const cancelImage = useCallback(() => {
    if (abortImage()) setStatus({ phase: 'canceled', operation: 'export' });
  }, [abortImage]);

  const exportImage = useCallback(async (
    submission: ImageExportWorkspaceSubmission,
    entry: 'quick_png' | 'workspace' = 'workspace',
  ) => {
    if (!begin('export')) return false;
    const quick = entry === 'quick_png' ? { width: submission.width, height: submission.height } : undefined;
    if (quick) setStatus({ phase: 'pending', operation: 'export', quick });
    const job = {
      controller: new AbortController(),
      finish: startExportAttempt(entry, submission.format),
    };
    imageJob.current = job;
    try {
      const request = createImageRequest(submission, false);
      if (!request) throw 'invalid-request';
      const blob = await exportImageBlob(request, job.controller.signal);
      if (imageJob.current !== job || job.controller.signal.aborted) return false;
      handoffMediaExportDownload(blob, request.filename);
      job.finish('success', {
        width: request.width,
        height: request.height,
        render_quality: request.renderQuality,
        ...getArtworkAnalyticsContext(request.document),
      });
      pendingRef.current = false;
      setStatus({ phase: 'success', operation: 'export', quick });
      onOutput?.();
      return true;
    } catch (error) {
      if (imageJob.current !== job) return false;
      const mediaError = isMediaExportErrorCode(error) ? error : 'render-failed';
      job.finish(error instanceof ImageRenderError ? error : mediaError);
      pendingRef.current = false;
      setStatus({ phase: 'error', operation: 'export', code: 'export-failed', quick, mediaError });
      return false;
    } finally {
      if (imageJob.current === job) imageJob.current = null;
    }
  }, [begin, createImageRequest, onOutput]);

  const exportAnimation = useCallback(async (
    submission: AnimationExportWorkspaceSubmission,
    signal: AbortSignal,
    onProgress: (progress: AnimationFramePipelineProgress) => void,
  ) => {
    if (!begin('export')) return false;
    const finish = startExportAttempt('workspace', submission.format);
    try {
      const canvas = getCanvas();
      const keyframes = document.animation?.viewKeyframes ?? [];
      const baseDuration = totalDuration(buildTimeline(keyframes));
      if (!canvas || keyframes.length < 2 || baseDuration <= 0) {
        finish('invalid-request');
        fail('export', 'export-failed');
        return false;
      }
      const exportDocument: FractalDocument = {
        ...document,
        render: { ...document.render, maxIterations: effectiveIterations },
      };
      const request = createMediaExportRequest({
        kind: 'animation',
        format: submission.format,
        width: submission.width,
        height: submission.height,
        fps: submission.fps,
        speed: normalizeAnimationPlaybackSpeed(document.animation?.speed),
        range: { start: 0, end: baseDuration },
        bitrate: resolveMediaExportVideoBitrate(
          submission.width,
          submission.height,
          submission.fps,
          submission.videoQuality,
        ),
        renderQuality: submission.renderQuality,
        background: submission.background,
        composition: submission.composition,
        filename: submission.filename,
        document: exportDocument,
        formulaAssets: readEffectiveFormulaAssets(document.formula.formulaId),
        sourceViewport: {
          width: Math.max(1, canvas.clientWidth || canvas.width),
          height: Math.max(1, canvas.clientHeight || canvas.height),
        },
        createdAt: Date.now(),
      });
      if (!request.ok || request.value.kind !== 'animation') {
        finish('invalid-request');
        fail('export', 'export-failed');
        return false;
      }
      const preflight = preflightMediaExportRequest(request.value, { qualified: true });
      if (!preflight.ok) {
        finish(preflight.code);
        fail('export', 'export-failed');
        return false;
      }
      const { exportAnimationBlob } = await import('@/lib/media-export-animation-encoder');
      const encoded = await exportAnimationBlob(
        request.value as AnimationExportRequest,
        { signal, onProgress },
      );
      signal.throwIfAborted();
      handoffMediaExportDownload(encoded.blob, request.value.filename);
      finish('success', {
        width: submission.width,
        height: submission.height,
        fps: submission.fps,
        render_quality: submission.renderQuality,
        ...getArtworkAnalyticsContext(document),
      });
      succeed('export');
      return {
        succeeded: true,
        repeatDownload: () => handoffMediaExportDownload(encoded.blob, request.value.filename),
      };
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        finish('canceled');
        pendingRef.current = false;
        clearStatus();
        return false;
      }
      finish(isMediaExportErrorCode(error) ? error : 'render-failed');
      fail('export', 'export-failed');
      return false;
    }
  }, [begin, clearStatus, document, effectiveIterations, fail, getCanvas, succeed]);

  const probeAnimation = useCallback(async (
    submission: AnimationExportWorkspaceSubmission,
    signal: AbortSignal,
  ): Promise<AnimationExportCapability> => {
    const canvas = getCanvas();
    const keyframes = document.animation?.viewKeyframes ?? [];
    const baseDuration = totalDuration(buildTimeline(keyframes));
    if (!canvas || keyframes.length < 2 || baseDuration <= 0) {
      return { qualified: false, reason: 'profile-unavailable' };
    }
    const exportDocument: FractalDocument = {
      ...document,
      render: { ...document.render, maxIterations: effectiveIterations },
    };
    const request = createMediaExportRequest({
      kind: 'animation',
      format: submission.format,
      width: submission.width,
      height: submission.height,
      fps: submission.fps,
      speed: normalizeAnimationPlaybackSpeed(document.animation?.speed),
      range: { start: 0, end: baseDuration },
      bitrate: resolveMediaExportVideoBitrate(
        submission.width,
        submission.height,
        submission.fps,
        submission.videoQuality,
      ),
      renderQuality: submission.renderQuality,
      background: submission.background,
      composition: submission.composition,
      filename: submission.filename,
      document: exportDocument,
      formulaAssets: readEffectiveFormulaAssets(document.formula.formulaId),
      sourceViewport: {
        width: Math.max(1, canvas.clientWidth || canvas.width),
        height: Math.max(1, canvas.clientHeight || canvas.height),
      },
      createdAt: Date.now(),
    });
    if (!request.ok || request.value.kind !== 'animation') {
      return { qualified: false, reason: 'profile-unavailable' };
    }
    const { probeAnimationExportCapability } = await import('@/lib/media-export-animation-encoder');
    const result = await probeAnimationExportCapability(request.value, signal);
    return { qualified: result.qualified, reason: result.reason };
  }, [document, effectiveIterations, getCanvas]);

  return {
    status,
    cloudPhase,
    clearStatus,
    resetCloudPhase,
    save,
    download,
    importFile,
    previewImage,
    cancelImage,
    exportImage,
    exportAnimation,
    probeAnimation,
  };
}
