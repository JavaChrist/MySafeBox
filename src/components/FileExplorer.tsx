import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft, RefreshCw, Upload, FolderPlus, Download, Trash2,
  Search, Grid, List, ChevronRight, Home, CheckSquare, Square,
  SortAsc, SortDesc, Eye, Pencil, FolderInput, Printer, FileDown, Link2,
  MoreHorizontal, ChevronUp, type LucideIcon
} from 'lucide-react';
import type { AuthUser } from '../services/firebase-auth';
import { APIService } from '../services/api';
import type { FirebaseFileItem } from '../services/filestation-api';
import { getFileIcon, formatFileSize, formatDate, sortFiles, validateEntryName } from '../utils/fileHelpers';
import { saveBlob, ZipAbortedError, type ZipProgress } from '../services/zipDownload';
import {
  isMobilePrintTarget, printPdfInPage, PrintAbortedError, type PrintBundle, type PrintProgress
} from '../services/printBundle';
import { FilePreviewModal } from './FilePreviewModal';
import { ShareModal } from './ShareModal';

interface ZipJob {
  progress: ZipProgress | null;
  error: string | null;
}

interface PrintJob {
  mode: 'print' | 'pdf';
  progress: PrintProgress | null;
  error: string | null;
  /** Renseigné à la fin, lorsque des documents ont été laissés de côté. */
  skipped: PrintBundle['skipped'] | null;
}

interface SelectionAction {
  label: string;
  icon: LucideIcon;
  run: () => void;
  disabled?: boolean;
}

interface SelectionActionGroup {
  label: string;
  actions: SelectionAction[];
}

function todayStamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function zipFileName(items: FirebaseFileItem[]): string {
  if (items.length === 1) return `${items[0].name}.zip`;
  return `MySafeBox-${todayStamp()}.zip`;
}

interface FileExplorerProps {
  apiService: APIService;
  user: AuthUser;
}

interface FileExplorerState {
  files: FirebaseFileItem[];
  currentPath: string;
  selectedFiles: string[];
  isLoading: boolean;
  error: string | null;
  searchTerm: string;
  viewMode: 'grid' | 'list';
  sortBy: 'name' | 'size' | 'date' | 'type';
  sortOrder: 'asc' | 'desc';
  showCreateFolderModal: boolean;
  showUploadModal: boolean;
  showDeleteModal: boolean;
  newFolderName: string;
  uploadProgress: number;
  previewFile: FirebaseFileItem | null;
  renameTarget: FirebaseFileItem | null;
  renameValue: string;
  renameError: string | null;
  isRenaming: boolean;
  moveTarget: FirebaseFileItem | null;
  movePath: string;
  moveFolders: FirebaseFileItem[];
  moveError: string | null;
  isMoving: boolean;
  moveLoading: boolean;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({ apiService, user }) => {
  const [state, setState] = useState<FileExplorerState>({
    files: [],
    currentPath: '',
    selectedFiles: [],
    isLoading: true,
    error: null,
    searchTerm: '',
    viewMode: 'grid',
    sortBy: 'name',
    sortOrder: 'asc',
    showCreateFolderModal: false,
    showUploadModal: false,
    showDeleteModal: false,
    newFolderName: '',
    uploadProgress: 0,
    previewFile: null,
    renameTarget: null,
    renameValue: '',
    renameError: null,
    isRenaming: false,
    moveTarget: null,
    movePath: '',
    moveFolders: [],
    moveError: null,
    isMoving: false,
    moveLoading: false
  });

  const [zipJob, setZipJob] = useState<ZipJob | null>(null);
  const zipAbortRef = useRef<AbortController | null>(null);
  const [shareTarget, setShareTarget] = useState<{ paths: string[]; label: string } | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const printAbortRef = useRef<AbortController | null>(null);

  // Ref pour éviter les dépendances cycliques
  const currentPathRef = useRef(state.currentPath);
  currentPathRef.current = state.currentPath;

  // Charger les fichiers
  const loadFiles = useCallback(async (path: string) => {
    setState(prev => ({ ...prev, isLoading: true, error: null }));

    try {
      const files = await apiService.listFiles(path);

      setState(prev => ({
        ...prev,
        files,
        currentPath: path,
        isLoading: false,
        selectedFiles: [] // Reset sélection
      }));
    } catch (error) {
      console.error('Load files error:', error);

      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erreur lors du chargement des fichiers',
        isLoading: false
      }));
    }
  }, [apiService]);

  // Chargement initial
  useEffect(() => {
    loadFiles('');
  }, [loadFiles]);

  const hasSelection = state.selectedFiles.length > 0;
  useEffect(() => {
    if (!hasSelection) setActionsOpen(false);
  }, [hasSelection]);

  useEffect(() => {
    if (!actionsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!actionsMenuRef.current?.contains(event.target as Node)) setActionsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [actionsOpen]);

  // Navigation vers un dossier
  const navigateToFolder = useCallback((folderName: string) => {
    const newPath = currentPathRef.current === ''
      ? folderName
      : `${currentPathRef.current}/${folderName}`;
    loadFiles(newPath);
  }, [loadFiles]);

  // Retour en arrière
  const goBack = useCallback(() => {
    if (currentPathRef.current === '') return;

    const pathParts = currentPathRef.current.split('/').filter(p => p);
    pathParts.pop();
    const newPath = pathParts.length === 0 ? '' : pathParts.join('/');
    loadFiles(newPath);
  }, [loadFiles]);

  // Recharger le dossier actuel
  const reloadCurrentFolder = useCallback(() => {
    loadFiles(currentPathRef.current);
  }, [loadFiles]);

  // Upload (tente d'utiliser le sélecteur fichiers natif Android/Chrome si dispo)
  const handleClickUpload = useCallback(async () => {
    try {
      const isAndroid = /Android/i.test(navigator.userAgent);
      const win = window as unknown as {
        showOpenFilePicker?: (options?: unknown) => Promise<Array<{ getFile: () => Promise<File> }>>;
      };

      if (isAndroid && typeof win.showOpenFilePicker === 'function') {
        let handles: Array<{ getFile: () => Promise<File> }>;
        try {
          handles = await win.showOpenFilePicker({
            multiple: true,
            types: [
              {
                description: 'Tous les fichiers',
                accept: { '*/*': ['.'] }
              }
            ]
          });
        } catch (err) {
          console.warn('Sélecteur fichiers natif indisponible, fallback input:', err);
          document.getElementById('file-upload')?.click();
          return;
        }

        setState(prev => ({ ...prev, isLoading: true, uploadProgress: 0, error: null }));
        for (let i = 0; i < handles.length; i++) {
          const file = await handles[i].getFile();
          await apiService.uploadFile(file, currentPathRef.current, (p) => {
            const total = ((i / handles.length) * 100) + (p / handles.length);
            setState(prev => ({ ...prev, uploadProgress: total }));
          });
        }
        await reloadCurrentFolder();
        setState(prev => ({ ...prev, isLoading: false, uploadProgress: 0 }));
        return;
      }
    } catch (error) {
      console.error('Upload error:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Impossible d\'envoyer ce fichier',
        isLoading: false,
        uploadProgress: 0
      }));
      return;
    }

    // Fallback: input file caché
    document.getElementById('file-upload')?.click();
  }, [apiService, reloadCurrentFolder]);

  // Aller à la racine
  const goHome = useCallback(() => {
    loadFiles('');
  }, [loadFiles]);

  // Gestion de la sélection (fichiers ET dossiers)
  const toggleFileSelection = (filename: string) => {
    setState(prev => ({
      ...prev,
      selectedFiles: prev.selectedFiles.includes(filename)
        ? prev.selectedFiles.filter(f => f !== filename)
        : [...prev.selectedFiles, filename]
    }));
  };

  const openPreview = (file: FirebaseFileItem) => {
    if (file.isdir) return;
    setState(prev => ({ ...prev, previewFile: file }));
  };

  const openRename = (file: FirebaseFileItem) => {
    setState(prev => ({
      ...prev,
      renameTarget: file,
      renameValue: file.name,
      renameError: null
    }));
  };

  // Dossier : ouverture. Fichier : aperçu. Ctrl/Cmd+clic : sélection.
  const handleItemClick = (file: FirebaseFileItem, event: React.MouseEvent) => {
    if (event.ctrlKey || event.metaKey) {
      toggleFileSelection(file.name);
      return;
    }
    if (file.isdir) {
      navigateToFolder(file.name);
      return;
    }
    openPreview(file);
  };

  const handleRename = async () => {
    if (!state.renameTarget) return;

    let safeName = '';
    try {
      safeName = validateEntryName(state.renameValue);
    } catch (error) {
      setState(prev => ({
        ...prev,
        renameError: error instanceof Error ? error.message : 'Nom invalide'
      }));
      return;
    }

    if (safeName === state.renameTarget.name) {
      setState(prev => ({ ...prev, renameTarget: null, renameValue: '', renameError: null }));
      return;
    }

    const target = state.renameTarget;
    setState(prev => ({ ...prev, isRenaming: true, renameError: null }));

    try {
      await apiService.renameItem(target.path, safeName, Boolean(target.isdir));
      setState(prev => ({
        ...prev,
        isRenaming: false,
        renameTarget: null,
        renameValue: '',
        previewFile: prev.previewFile?.path === target.path ? null : prev.previewFile
      }));
      await reloadCurrentFolder();
    } catch (error) {
      console.error('Rename error:', error);
      const message = error instanceof Error ? error.message : 'Impossible de renommer';
      setState(prev => ({
        ...prev,
        isRenaming: false,
        renameError: prev.renameTarget ? message : null,
        error: prev.renameTarget ? prev.error : message
      }));
    }
  };

  const closeMove = () => {
    setState(prev => ({
      ...prev,
      moveTarget: null,
      moveFolders: [],
      moveError: null,
      isMoving: false,
      moveLoading: false
    }));
  };

  useEffect(() => {
    if (!state.moveTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeMove();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.moveTarget]);

  const loadMoveFolders = async (path: string, target: FirebaseFileItem) => {
    setState(prev => ({ ...prev, moveLoading: true, movePath: path, moveError: null }));
    try {
      const items = await apiService.listFiles(path);
      setState(prev => ({
        ...prev,
        moveLoading: false,
        moveFolders: items.filter((item) => item.isdir && item.path !== target.path)
      }));
    } catch (error) {
      console.error('Move list error:', error);
      setState(prev => ({
        ...prev,
        moveLoading: false,
        moveError: 'Impossible de lister les dossiers'
      }));
    }
  };

  const openMove = (file: FirebaseFileItem) => {
    setState(prev => ({
      ...prev,
      moveTarget: file,
      movePath: '',
      moveFolders: [],
      moveError: null,
      isMoving: false
    }));
    void loadMoveFolders('', file);
  };

  const handleMove = async () => {
    const target = state.moveTarget;
    if (!target || state.isMoving) return;
    const slash = target.path.lastIndexOf('/');
    const currentFolder = slash === -1 ? '' : target.path.slice(0, slash);
    if (state.movePath === currentFolder) {
      setState(prev => ({ ...prev, moveError: 'Cet élément est déjà dans ce dossier' }));
      return;
    }

    setState(prev => ({ ...prev, isMoving: true, moveError: null }));
    try {
      await apiService.moveItem(target.path, state.movePath, Boolean(target.isdir));
      setState(prev => ({
        ...prev,
        isMoving: false,
        moveTarget: null,
        moveFolders: [],
        previewFile: prev.previewFile?.path === target.path ? null : prev.previewFile
      }));
      await reloadCurrentFolder();
    } catch (error) {
      console.error('Move error:', error);
      setState(prev => ({
        ...prev,
        isMoving: false,
        moveError: error instanceof Error ? error.message : 'Impossible de déplacer cet élément'
      }));
    }
  };

  // Sélectionner tout / Désélectionner tout
  const toggleSelectAll = () => {
    setState(prev => ({
      ...prev,
      selectedFiles: prev.selectedFiles.length === prev.files.length
        ? []
        : prev.files.map(f => f.name)
    }));
  };

  // Créer un nouveau dossier
  const handleCreateFolder = async () => {
    // Validation du nom de dossier
    if (!state.newFolderName.trim()) {
      setState(prev => ({
        ...prev,
        error: 'Veuillez entrer un nom de dossier'
      }));
      return;
    }

    try {
      setState(prev => ({ ...prev, isLoading: true }));
      const success = await apiService.createFolder(currentPathRef.current, state.newFolderName);

      if (success) {
        // Recharger les fichiers et fermer la modal
        await reloadCurrentFolder();
        setState(prev => ({
          ...prev,
          showCreateFolderModal: false,
          newFolderName: '',
          isLoading: false
        }));
      }
    } catch (error) {
      console.error('Create folder error:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erreur lors de la création du dossier',
        isLoading: false,
        showCreateFolderModal: false,
        newFolderName: ''
      }));
    }
  };

  // Upload de fichiers
  const handleUpload = async (files: FileList) => {
    if (!files || files.length === 0) return;

    try {
      setState(prev => ({ ...prev, isLoading: true, uploadProgress: 0, error: null }));

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const progress = ((i + 1) / files.length) * 100;

        await apiService.uploadFile(file, currentPathRef.current, (fileProgress) => {
          const totalProgress = ((i / files.length) * 100) + (fileProgress / files.length);
          setState(prev => ({ ...prev, uploadProgress: totalProgress }));
        });

        setState(prev => ({ ...prev, uploadProgress: progress }));
      }

      // Recharger les fichiers
      await reloadCurrentFolder();
      setState(prev => ({
        ...prev,
        showUploadModal: false,
        isLoading: false,
        uploadProgress: 0
      }));
    } catch (error) {
      console.error('Upload error:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erreur lors de l\'upload',
        isLoading: false,
        uploadProgress: 0
      }));
    }
  };

  // Ouvrir la modale de suppression
  const openDeleteModal = () => {
    if (state.selectedFiles.length === 0) return;
    setState(prev => ({ ...prev, showDeleteModal: true }));
  };

  // Supprimer les fichiers sélectionnés
  const handleDeleteSelected = async () => {
    try {
      setState(prev => ({
        ...prev,
        isLoading: true,
        showDeleteModal: false,
        previewFile: null,
        renameTarget: null
      }));

      const pathsToDelete = state.selectedFiles.map(filename => {
        return currentPathRef.current === '' ? filename : `${currentPathRef.current}/${filename}`;
      });

      const success = await apiService.deleteFiles(pathsToDelete);

      if (success) {
        // Recharger les fichiers
        await reloadCurrentFolder();
        setState(prev => ({ ...prev, isLoading: false }));
      }
    } catch (error) {
      console.error('Delete error:', error);
      setState(prev => ({
        ...prev,
        error: error instanceof Error ? error.message : 'Erreur lors de la suppression',
        isLoading: false
      }));
    }
  };

  // Télécharger un fichier
  const handleDownload = async (file: FirebaseFileItem) => {
    if (file.isdir) return; // Ne pas télécharger les dossiers

    try {
      const filePath = currentPathRef.current === '' ? file.name : `${currentPathRef.current}/${file.name}`;
      await apiService.downloadFile(filePath, file.name);
    } catch (error) {
      console.error('Download error:', error);
      setState(prev => ({
        ...prev,
        error: 'Erreur lors du téléchargement'
      }));
    }
  };

  // Télécharger plusieurs éléments (ou un dossier) dans un ZIP
  const startZipDownload = async (items: FirebaseFileItem[]) => {
    if (items.length === 0 || zipAbortRef.current) return;
    const base = currentPathRef.current.replace(/^\/+/, '');
    const entries = items.map((item) => ({
      path: base ? `${base}/${item.name}` : item.name,
      isDirectory: Boolean(item.isdir)
    }));
    const controller = new AbortController();
    zipAbortRef.current = controller;
    setZipJob({ progress: null, error: null });

    let lastReport = 0;
    let lastFilesDone = -1;
    let lastPhase = '';
    const onProgress = (progress: ZipProgress) => {
      const now = performance.now();
      const milestone = progress.filesDone !== lastFilesDone || progress.phase !== lastPhase;
      if (!milestone && now - lastReport < 150) return;
      lastReport = now;
      lastFilesDone = progress.filesDone;
      lastPhase = progress.phase;
      setZipJob((job) => (job ? { ...job, progress } : job));
    };

    try {
      await apiService.downloadAsZip(entries, zipFileName(items), controller.signal, onProgress);
      if (zipAbortRef.current === controller) setZipJob(null);
    } catch (error) {
      if (error instanceof ZipAbortedError || controller.signal.aborted) return;
      console.error('Zip download error:', error);
      setZipJob({
        progress: null,
        error: error instanceof Error ? error.message : 'Impossible de préparer le téléchargement'
      });
    } finally {
      if (zipAbortRef.current === controller) zipAbortRef.current = null;
    }
  };

  const closeZipJob = useCallback(() => {
    zipAbortRef.current?.abort();
    zipAbortRef.current = null;
    setZipJob(null);
  }, []);

  useEffect(() => () => zipAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!zipJob) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeZipJob();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zipJob, closeZipJob]);

  // Regrouper les documents sélectionnés dans un PDF, puis l'imprimer ou l'enregistrer
  const startPrintJob = async (mode: PrintJob['mode'], items: FirebaseFileItem[]) => {
    if (printAbortRef.current) return;
    const files = items.filter((item) => !item.isdir);
    const folderSkips = items
      .filter((item) => item.isdir)
      .map((item) => ({ name: item.name, reason: 'les dossiers ne sont pas imprimés, ouvrez-les pour choisir les documents' }));
    if (files.length === 0) return;

    // Sur téléphone, l'onglet doit s'ouvrir pendant le clic, sinon le navigateur le bloque.
    const tab = mode === 'print' && isMobilePrintTarget() ? window.open('', '_blank') : null;

    const base = currentPathRef.current.replace(/^\/+/, '');
    const controller = new AbortController();
    printAbortRef.current = controller;
    setPrintJob({ mode, progress: null, error: null, skipped: null });

    try {
      const bundle = await apiService.buildPrintBundle(
        files.map((file) => ({ path: base ? `${base}/${file.name}` : file.name, name: file.name })),
        controller.signal,
        (progress) => setPrintJob((job) => (job ? { ...job, progress } : job))
      );
      if (controller.signal.aborted) throw new PrintAbortedError();

      if (mode === 'pdf') {
        saveBlob(bundle.pdf, `MySafeBox-documents-${todayStamp()}.pdf`);
      } else if (tab) {
        tab.location.href = URL.createObjectURL(bundle.pdf);
      } else {
        printPdfInPage(bundle.pdf);
      }

      const skipped = [...folderSkips, ...bundle.skipped];
      setPrintJob(skipped.length > 0 ? { mode, progress: null, error: null, skipped } : null);
    } catch (error) {
      tab?.close();
      if (error instanceof PrintAbortedError || controller.signal.aborted) return;
      console.error('Print bundle error:', error);
      setPrintJob({
        mode,
        progress: null,
        error: error instanceof Error ? error.message : 'Impossible de préparer les documents',
        skipped: null
      });
    } finally {
      if (printAbortRef.current === controller) printAbortRef.current = null;
    }
  };

  const closePrintJob = useCallback(() => {
    printAbortRef.current?.abort();
    printAbortRef.current = null;
    setPrintJob(null);
  }, []);

  useEffect(() => () => printAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!printJob) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closePrintJob();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [printJob, closePrintJob]);

  // Tri
  const handleSort = (newSortBy: typeof state.sortBy) => {
    setState(prev => ({
      ...prev,
      sortBy: newSortBy,
      sortOrder: prev.sortBy === newSortBy && prev.sortOrder === 'asc' ? 'desc' : 'asc'
    }));
  };

  // Fichiers filtrés et triés
  const filteredAndSortedFiles = React.useMemo(() => {
    let filtered = state.files;

    // Filtrage par recherche
    if (state.searchTerm) {
      filtered = filtered.filter(file =>
        file.name.toLowerCase().includes(state.searchTerm.toLowerCase())
      );
    }

    // Tri
    return sortFiles(filtered, state.sortBy, state.sortOrder);
  }, [state.files, state.searchTerm, state.sortBy, state.sortOrder]);

  // Breadcrumb
  const breadcrumbParts = state.currentPath === '' ? [] : state.currentPath.split('/').filter(p => p);
  const selectedItems = state.files.filter((file) => state.selectedFiles.includes(file.name));
  const singleSelection = selectedItems.length === 1 ? selectedItems[0] : null;
  const downloadAsZip = selectedItems.length > 1 || Boolean(singleSelection?.isdir);

  const handleDownloadSelection = () => {
    if (singleSelection && !singleSelection.isdir) {
      handleDownload(singleSelection);
    } else {
      void startZipDownload(selectedItems);
    }
  };

  const hasSelectedFiles = selectedItems.some((item) => !item.isdir);
  const printSelection = (mode: PrintJob['mode']) => {
    void startPrintJob(mode, sortFiles(selectedItems, state.sortBy, state.sortOrder));
  };

  const openShare = (items: FirebaseFileItem[]) => {
    if (items.length === 0) return;
    const base = currentPathRef.current.replace(/^\/+/, '');
    setShareTarget({
      paths: items.map((item) => (base ? `${base}/${item.name}` : item.name)),
      label: items.length === 1 ? items[0].name : `${items.length} éléments sélectionnés`
    });
  };

  const selectionActionGroups: SelectionActionGroup[] = [
    {
      label: 'Document',
      actions: [
        singleSelection && !singleSelection.isdir
          ? { label: 'Aperçu', icon: Eye, run: () => openPreview(singleSelection) }
          : null,
        singleSelection ? { label: 'Renommer', icon: Pencil, run: () => openRename(singleSelection) } : null,
        singleSelection ? { label: 'Déplacer', icon: FolderInput, run: () => openMove(singleSelection) } : null
      ].filter((action): action is SelectionAction => action !== null)
    },
    {
      label: 'Envoyer',
      actions: [
        {
          label: downloadAsZip ? 'Télécharger (ZIP)' : 'Télécharger',
          icon: Download,
          run: handleDownloadSelection,
          disabled: downloadAsZip && zipJob !== null
        },
        { label: 'Partager par lien', icon: Link2, run: () => openShare(selectedItems) }
      ]
    },
    {
      label: 'Imprimer',
      actions: hasSelectedFiles
        ? [
          { label: 'Imprimer', icon: Printer, run: () => printSelection('print'), disabled: printJob !== null },
          { label: 'Enregistrer en PDF', icon: FileDown, run: () => printSelection('pdf'), disabled: printJob !== null }
        ]
        : []
    }
  ].filter((group) => group.actions.length > 0);

  const zipProgress = zipJob?.progress;
  const zipPercent = zipProgress && zipProgress.bytesTotal > 0
    ? Math.min(100, Math.round((zipProgress.bytesDone / zipProgress.bytesTotal) * 100))
    : 0;

  return (
    <div className="h-full flex flex-col bg-gray-900">
      {/* Header avec navigation */}
      <div className="bg-gray-800 border-b border-gray-700 p-4">
        {/* Barre de navigation */}
        <div className="flex items-center gap-3 mb-4">
          <button
            onClick={goBack}
            disabled={state.currentPath === '/'}
            className="btn-secondary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <button
            onClick={goHome}
            className="btn-secondary"
          >
            <Home className="w-4 h-4" />
          </button>

          <button
            onClick={reloadCurrentFolder}
            disabled={state.isLoading}
            className="btn-secondary disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${state.isLoading ? 'animate-spin' : ''}`} />
          </button>

          <div className="flex-1" />

          {/* Actions */}
          <input
            type="file"
            multiple
            className="hidden"
            id="file-upload"
            onChange={(e) => e.target.files && handleUpload(e.target.files)}
          />
          {state.currentPath !== '/' && (
            <button
              className="inline-flex items-center justify-center px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 w-[75px]"
              onClick={handleClickUpload}
              title="Upload de fichiers"
            >
              <Upload className="w-3 h-3 mr-1.5" />
              Upload
            </button>
          )}

          {state.currentPath !== '/' && (
            <button
              className="inline-flex items-center justify-center px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white text-sm rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-green-500 w-[75px]"
              onClick={() => setState(prev => ({ ...prev, showCreateFolderModal: true }))}
              title="Nouveau dossier"
            >
              <FolderPlus className="w-3 h-3 mr-1.5" />
              New
            </button>
          )}


        </div>

        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-gray-300 mb-4">
          <span className="text-blue-400 cursor-pointer" onClick={goHome}>
            {user.displayName || user.email}
          </span>
          {breadcrumbParts.map((part, index) => (
            <React.Fragment key={index}>
              <ChevronRight className="w-4 h-4 text-gray-500" />
              <span
                className={index === breadcrumbParts.length - 1 ? 'text-white' : 'text-blue-400 cursor-pointer'}
                onClick={() => {
                  if (index < breadcrumbParts.length - 1) {
                    const newPath = '/' + breadcrumbParts.slice(0, index + 1).join('/');
                    loadFiles(newPath);
                  }
                }}
              >
                {part}
              </span>
            </React.Fragment>
          ))}
        </div>

        {/* Barre de recherche et options */}
        <div className="flex items-center gap-3">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Rechercher des fichiers..."
              value={state.searchTerm}
              onChange={(e) => setState(prev => ({ ...prev, searchTerm: e.target.value }))}
              className="input-standard pl-10"
            />
          </div>

          <div className="flex gap-1 bg-gray-700 rounded-md p-1">
            <button
              onClick={() => setState(prev => ({ ...prev, viewMode: 'grid' }))}
              className={`p-2 rounded ${state.viewMode === 'grid' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white'}`}
            >
              <Grid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setState(prev => ({ ...prev, viewMode: 'list' }))}
              className={`p-2 rounded ${state.viewMode === 'list' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-white'}`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Contenu principal */}
      <div className="flex-1 overflow-auto p-4">
        {state.isLoading ? (
          <div className="flex items-center justify-center h-64">
            <RefreshCw className="w-8 h-8 animate-spin text-blue-500" />
            <span className="ml-3 text-gray-300">Chargement...</span>
          </div>
        ) : state.error ? (
          <div className="flex items-center justify-center h-64">
            <div className="text-center">
              <div className="text-red-400 mb-2">{state.error}</div>
              <button onClick={reloadCurrentFolder} className="btn-primary">
                Réessayer
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header de liste avec tri */}
            {state.viewMode === 'list' && filteredAndSortedFiles.length > 0 && (
              <div className="flex items-center gap-4 pb-2 mb-4 border-b border-gray-700 text-sm text-gray-400">
                <div className="w-8">
                  <button onClick={toggleSelectAll} className="text-gray-400 hover:text-white">
                    {state.selectedFiles.length === state.files.length ?
                      <CheckSquare className="w-4 h-4" /> :
                      <Square className="w-4 h-4" />
                    }
                  </button>
                </div>
                <div className="flex-1 cursor-pointer flex items-center gap-1" onClick={() => handleSort('name')}>
                  Nom
                  {state.sortBy === 'name' && (
                    state.sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />
                  )}
                </div>
                <div className="w-24 cursor-pointer flex items-center gap-1" onClick={() => handleSort('size')}>
                  Taille
                  {state.sortBy === 'size' && (
                    state.sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />
                  )}
                </div>
                <div className="w-32 cursor-pointer flex items-center gap-1" onClick={() => handleSort('date')}>
                  Modifié
                  {state.sortBy === 'date' && (
                    state.sortOrder === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />
                  )}
                </div>
                <div className="w-44">Actions</div>
              </div>
            )}



            {/* Liste/Grille des fichiers */}
            {filteredAndSortedFiles.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                {state.searchTerm ? 'Aucun fichier trouvé' : 'Ce dossier est vide'}
              </div>
            ) : state.viewMode === 'grid' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {filteredAndSortedFiles.map((file) => {
                  const { icon: IconComponent, color } = getFileIcon(file.name, file.isdir);
                  const isSelected = state.selectedFiles.includes(file.name);

                  return (
                    <div
                      key={file.name}
                      className={`card hover:bg-gray-700 cursor-pointer transition-colors relative ${isSelected ? 'ring-2 ring-blue-500' : ''
                        }`}
                      onClick={(e) => handleItemClick(file, e)}
                    >
                      <div className="text-center">
                        <IconComponent className={`w-12 h-12 mx-auto mb-2 ${color}`} />
                        <div className="text-sm text-white truncate" title={file.isdir ? file.name : `Afficher ${file.name}`}>
                          {file.name}
                        </div>
                        {!file.isdir && (
                          <div className="text-xs text-gray-400 mt-1">
                            {formatFileSize(file.size)}
                          </div>
                        )}
                      </div>

                      {/* Checkbox pour fichiers ET dossiers */}
                      <div
                        className="absolute top-2 right-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFileSelection(file.name);
                        }}
                      >
                        {isSelected ?
                          <CheckSquare className="w-4 h-4 text-blue-500" /> :
                          <Square className="w-4 h-4 text-gray-400 hover:text-white" />
                        }
                      </div>


                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-1">
                {filteredAndSortedFiles.map((file) => {
                  const { icon: IconComponent, color } = getFileIcon(file.name, file.isdir);
                  const isSelected = state.selectedFiles.includes(file.name);

                  return (
                    <div
                      key={file.name}
                      className={`flex items-center gap-4 p-3 rounded-md hover:bg-gray-800 cursor-pointer transition-colors ${isSelected ? 'bg-gray-800 ring-2 ring-blue-500' : ''
                        }`}
                      onClick={(e) => handleItemClick(file, e)}
                    >
                      <div className="w-8">
                        {/* Checkbox pour fichiers ET dossiers */}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFileSelection(file.name);
                          }}
                          className="text-gray-400 hover:text-white"
                        >
                          {isSelected ?
                            <CheckSquare className="w-4 h-4 text-blue-500" /> :
                            <Square className="w-4 h-4" />
                          }
                        </button>
                      </div>

                      <IconComponent className={`w-6 h-6 ${color} flex-shrink-0`} />

                      <div className="flex-1 min-w-0">
                        <div className="text-white truncate">{file.name}</div>
                      </div>

                      <div className="w-24 text-sm text-gray-400 text-right">
                        {formatFileSize(file.size)}
                      </div>

                      <div className="w-32 text-sm text-gray-400">
                        {formatDate(file.lastModified)}
                      </div>

                      <div className="w-44 flex gap-1">
                        {!file.isdir && (
                          <button
                            className="p-1 text-gray-400 hover:text-white rounded"
                            title="Aperçu"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPreview(file);
                            }}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          className="p-1 text-gray-400 hover:text-white rounded"
                          title="Renommer"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRename(file);
                          }}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          className="p-1 text-gray-400 hover:text-white rounded"
                          title="Déplacer"
                          onClick={(e) => {
                            e.stopPropagation();
                            openMove(file);
                          }}
                        >
                          <FolderInput className="w-4 h-4" />
                        </button>
                        <button
                          className="p-1 text-gray-400 hover:text-white rounded disabled:opacity-50"
                          title={file.isdir ? 'Télécharger le dossier (ZIP)' : 'Télécharger'}
                          disabled={file.isdir && zipJob !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (file.isdir) {
                              void startZipDownload([file]);
                            } else {
                              handleDownload(file);
                            }
                          }}
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          className="p-1 text-gray-400 hover:text-red-400 rounded"
                          title="Supprimer"
                          onClick={(e) => {
                            e.stopPropagation();
                            setState(prev => ({
                              ...prev,
                              selectedFiles: [file.name],
                              showDeleteModal: true
                            }));
                          }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer avec actions sélection */}
      {state.selectedFiles.length > 0 && (
        <div className="bg-gray-800 border-t border-gray-700 px-4 py-3 flex flex-col items-center gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
          <span className="text-sm sm:text-base text-gray-300 min-w-0 truncate sm:justify-self-start">
            {state.selectedFiles.length}{' '}
            <span className="hidden sm:inline">{state.selectedFiles.length > 1 ? 'éléments ' : 'élément '}</span>
            {state.selectedFiles.length > 1 ? 'sélectionnés' : 'sélectionné'}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <div ref={actionsMenuRef} className="relative">
              <button
                type="button"
                className="btn-secondary inline-flex items-center"
                aria-haspopup="menu"
                aria-expanded={actionsOpen}
                onClick={() => setActionsOpen((open) => !open)}
              >
                <MoreHorizontal className="w-4 h-4 mr-2" />
                Actions
                <ChevronUp
                  className={`w-4 h-4 ml-2 text-gray-400 transition-transform ${actionsOpen ? '' : 'rotate-180'}`}
                />
              </button>
              {actionsOpen && (
                <div
                  role="menu"
                  className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-30 w-60 max-w-[calc(100vw-2rem)] rounded-lg border border-gray-700 bg-gray-800 py-1 shadow-xl"
                >
                  {selectionActionGroups.map((group, index) => (
                    <div
                      key={group.label}
                      role="group"
                      aria-label={group.label}
                      className={index > 0 ? 'mt-1 border-t border-gray-700 pt-1' : ''}
                    >
                      <p className="px-3 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-gray-500">
                        {group.label}
                      </p>
                      {group.actions.map((action) => (
                        <button
                          key={action.label}
                          type="button"
                          role="menuitem"
                          disabled={action.disabled}
                          className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-50 disabled:hover:bg-transparent"
                          onClick={() => {
                            setActionsOpen(false);
                            action.run();
                          }}
                        >
                          <action.icon className="w-4 h-4 text-gray-400" />
                          {action.label}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn-secondary inline-flex items-center text-red-400 hover:text-red-300"
              onClick={openDeleteModal}
              title="Supprimer la sélection"
              aria-label="Supprimer la sélection"
            >
              <Trash2 className="w-4 h-4 sm:mr-2" />
              <span className="hidden sm:inline">Supprimer</span>
            </button>
          </div>
        </div>
      )}

      {zipJob && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="zip-title" className="card max-w-md w-full">
            <h3 id="zip-title" className="text-lg font-semibold text-white mb-2">
              {zipJob.error ? 'Téléchargement impossible' : 'Préparation du ZIP'}
            </h3>
            {zipJob.error ? (
              <p className="text-sm text-red-400 mb-6">{zipJob.error}</p>
            ) : (
              <div className="mb-6">
                <p className="text-sm text-gray-300 mb-3">
                  {!zipProgress || zipProgress.phase === 'listing'
                    ? 'Inventaire des fichiers...'
                    : zipProgress.phase === 'saving'
                      ? 'Enregistrement du fichier ZIP...'
                      : `${zipProgress.filesDone} / ${zipProgress.filesTotal} fichier(s) · ${zipProgress.bytesDone > 0 ? formatFileSize(zipProgress.bytesDone) : '0 B'} sur ${formatFileSize(zipProgress.bytesTotal)}`}
                </p>
                <div className="h-2 w-full bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-[width] duration-200"
                    style={{ width: `${zipProgress?.phase === 'saving' ? 100 : zipPercent}%` }}
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" className="btn-secondary" onClick={closeZipJob}>
                {zipJob.error ? 'Fermer' : 'Annuler'}
              </button>
            </div>
          </div>
        </div>
      )}

      {shareTarget && (
        <ShareModal paths={shareTarget.paths} label={shareTarget.label} onClose={() => setShareTarget(null)} />
      )}

      {printJob && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="print-title" className="card max-w-md w-full">
            <h3 id="print-title" className="text-lg font-semibold text-white mb-2">
              {printJob.error
                ? (printJob.mode === 'print' ? 'Impression impossible' : 'Enregistrement impossible')
                : printJob.skipped
                  ? 'Documents non inclus'
                  : printJob.mode === 'print' ? 'Préparation de l\'impression' : 'Préparation du PDF'}
            </h3>
            {printJob.error ? (
              <p className="text-sm text-red-400 mb-6">{printJob.error}</p>
            ) : printJob.skipped ? (
              <div className="mb-6">
                <p className="text-sm text-gray-300 mb-3">
                  {printJob.mode === 'print'
                    ? 'Les autres documents ont été envoyés à l\'impression. Ceux-ci ont été laissés de côté :'
                    : 'Le PDF a été enregistré. Ces documents n\'y figurent pas :'}
                </p>
                <ul className="text-sm text-gray-400 space-y-1 max-h-48 overflow-auto">
                  {printJob.skipped.map((item) => (
                    <li key={item.name} className="break-words">
                      <span className="text-gray-200">{item.name}</span> : {item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mb-6">
                <p className="text-sm text-gray-300 mb-3">
                  {printJob.progress
                    ? `${printJob.progress.done} / ${printJob.progress.total} document(s)`
                    : 'Lecture des documents...'}
                </p>
                <div className="h-2 w-full bg-gray-700 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-[width] duration-200"
                    style={{
                      width: `${printJob.progress && printJob.progress.total > 0
                        ? Math.round((printJob.progress.done / printJob.progress.total) * 100)
                        : 0}%`
                    }}
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" className="btn-secondary" onClick={closePrintJob}>
                {printJob.error || printJob.skipped ? 'Fermer' : 'Annuler'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal création de dossier */}
      {state.showCreateFolderModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-gray-800 rounded-lg p-6 w-96">
            <h3 className="text-lg font-semibold text-white mb-4">Nouveau dossier</h3>
            <input
              type="text"
              placeholder="Nom du dossier"
              value={state.newFolderName}
              onChange={(e) => setState(prev => ({ ...prev, newFolderName: e.target.value }))}
              className="input-standard w-full mb-4"
              onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
              autoFocus
            />
            <div className="flex gap-3 justify-end">
              <button
                className="btn-secondary"
                onClick={() => setState(prev => ({
                  ...prev,
                  showCreateFolderModal: false,
                  newFolderName: ''
                }))}
              >
                Annuler
              </button>
              <button
                className="btn-primary"
                onClick={handleCreateFolder}
                disabled={!state.newFolderName.trim() || state.isLoading}
              >
                Créer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de suppression */}
      {state.showDeleteModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-gray-800 rounded-lg p-6 w-96">
            <h3 className="text-lg font-semibold text-white mb-4">Confirmer la suppression</h3>
            <p className="text-gray-300 mb-6">
              Êtes-vous sûr de vouloir supprimer {state.selectedFiles.length} élément(s) ?
              <br />
              <span className="text-yellow-400 text-sm">
                Les dossiers seront supprimés avec tout leur contenu.
              </span>
              <br />
              <span className="text-red-400 text-sm">Cette action est irréversible.</span>
            </p>
            <div className="flex gap-3 justify-end">
              <button
                className="btn-secondary"
                onClick={() => setState(prev => ({ ...prev, showDeleteModal: false }))}
              >
                Annuler
              </button>
              <button
                className="btn-primary bg-red-600 hover:bg-red-700"
                onClick={handleDeleteSelected}
                disabled={state.isLoading}
              >
                {state.isLoading ? 'Suppression...' : 'Supprimer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {state.previewFile && (
        <FilePreviewModal
          file={state.previewFile}
          apiService={apiService}
          onClose={() => setState(prev => ({ ...prev, previewFile: null }))}
          onRename={() => {
            if (state.previewFile) openRename(state.previewFile);
          }}
          onDownload={() => apiService.downloadFile(state.previewFile!.path, state.previewFile!.name)}
        />
      )}

      {state.renameTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="rename-title"
            className="bg-gray-800 rounded-lg p-6 w-full max-w-md border border-gray-700"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setState(prev => ({ ...prev, renameTarget: null, renameValue: '', renameError: null }));
              }
            }}
          >
            <h3 id="rename-title" className="text-lg font-semibold text-white mb-2">
              Renommer
            </h3>
            <p className="text-sm text-gray-400 mb-4">
              {state.renameTarget.isdir
                ? 'Le dossier et son contenu prennent le nouveau nom. Cela peut prendre un moment.'
                : 'Le fichier reste au même endroit, sous son nouveau nom.'}
            </p>
            {state.renameError && (
              <p className="text-sm text-red-400 mb-3">{state.renameError}</p>
            )}
            <input
              type="text"
              value={state.renameValue}
              onChange={(e) => setState(prev => ({ ...prev, renameValue: e.target.value, renameError: null }))}
              className="input-standard w-full mb-4"
              autoFocus
              autoComplete="off"
              disabled={state.isRenaming}
              onFocus={(e) => {
                const value = e.target.value;
                const dot = state.renameTarget?.isdir ? -1 : value.lastIndexOf('.');
                if (dot > 0) {
                  e.target.setSelectionRange(0, dot);
                } else {
                  e.target.select();
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRename();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setState(prev => ({ ...prev, renameTarget: null, renameValue: '', renameError: null }));
                }
              }}
            />
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setState(prev => ({
                  ...prev,
                  renameTarget: null,
                  renameValue: '',
                  renameError: null
                }))}
              >
                Annuler
              </button>
              <button
                className="btn-primary disabled:opacity-50"
                onClick={handleRename}
                disabled={state.isRenaming || !state.renameValue.trim() || state.renameValue.trim() === state.renameTarget.name}
              >
                {state.isRenaming ? 'Renommage...' : 'Renommer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {state.moveTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="move-title"
            className="card max-w-md w-full"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !state.isMoving) closeMove();
            }}
          >
            <h3 id="move-title" className="text-lg font-semibold text-white mb-2">
              Déplacer
            </h3>
            <p className="text-sm text-gray-400 mb-1 truncate">{state.moveTarget.name}</p>
            <p className="text-sm text-gray-300 mb-4">
              Destination : {state.movePath || 'Racine'}
            </p>
            {state.moveError && (
              <p className="text-sm text-red-400 mb-3">{state.moveError}</p>
            )}
            <div className="max-h-64 overflow-y-auto border border-gray-700 rounded-md mb-4">
              {state.movePath && (
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-gray-300 hover:bg-gray-700"
                  onClick={() => {
                    const slash = state.movePath.lastIndexOf('/');
                    void loadMoveFolders(slash === -1 ? '' : state.movePath.slice(0, slash), state.moveTarget!);
                  }}
                  disabled={state.isMoving || state.moveLoading}
                >
                  Dossier parent
                </button>
              )}
              {state.moveLoading ? (
                <p className="px-3 py-4 text-sm text-gray-400">Chargement...</p>
              ) : state.moveFolders.length === 0 ? (
                <p className="px-3 py-4 text-sm text-gray-400">Aucun sous-dossier</p>
              ) : (
                state.moveFolders.map((folder) => (
                  <button
                    key={folder.path}
                    type="button"
                    className="w-full text-left px-3 py-2 text-white hover:bg-gray-700 truncate"
                    onClick={() => void loadMoveFolders(folder.path, state.moveTarget!)}
                    disabled={state.isMoving}
                  >
                    {folder.name}
                  </button>
                ))
              )}
            </div>
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                className="btn-secondary"
                onClick={closeMove}
              >
                Annuler
              </button>
              <button
                type="button"
                className="btn-primary disabled:opacity-50"
                onClick={handleMove}
                disabled={state.isMoving || state.moveLoading}
              >
                {state.isMoving ? 'Déplacement...' : 'Déplacer ici'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};