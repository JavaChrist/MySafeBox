import { FirebaseStorageService, type FirebaseFileItem, type SheetPreview } from './filestation-api';
import type { AuthUser } from './firebase-auth';
import type { ZipProgress } from './zipDownload';
import type { PrintBundle, PrintProgress } from './printBundle';

export class APIService {
  private storageService: FirebaseStorageService;
  private user: AuthUser;

  constructor(user: AuthUser) {
    this.user = user;
    this.storageService = new FirebaseStorageService(user.uid);
  }

  // Lister les fichiers
  async listFiles(path: string = ''): Promise<FirebaseFileItem[]> {
    return await this.storageService.listFiles(path);
  }

  // Créer un dossier
  async createFolder(path: string, name: string): Promise<boolean> {
    return await this.storageService.createFolder(path, name);
  }

  // Upload un fichier
  async uploadFile(
    file: File,
    path: string = '',
    onProgress?: (progress: number) => void
  ): Promise<boolean> {
    return await this.storageService.uploadFile(file, path, onProgress);
  }

  // Télécharger un fichier
  async downloadFile(path: string, filename: string): Promise<void> {
    return await this.storageService.downloadFile(path, filename);
  }

  // Télécharger plusieurs éléments dans un seul ZIP
  async downloadAsZip(
    items: Array<{ path: string; isDirectory: boolean }>,
    zipName: string,
    signal: AbortSignal,
    onProgress: (progress: ZipProgress) => void
  ): Promise<void> {
    return await this.storageService.downloadAsZip(items, zipName, signal, onProgress);
  }

  // Regrouper plusieurs documents dans un seul PDF (impression ou enregistrement)
  async buildPrintBundle(
    items: Array<{ path: string; name: string }>,
    signal: AbortSignal,
    onProgress: (progress: PrintProgress) => void
  ): Promise<PrintBundle> {
    return await this.storageService.buildPrintBundle(items, signal, onProgress);
  }

  // Supprimer des fichiers
  async deleteFiles(paths: string[]): Promise<boolean> {
    return await this.storageService.deleteFiles(paths);
  }

  // Obtenir l'URL de téléchargement
  async getDownloadUrl(path: string): Promise<string> {
    return await this.storageService.getDownloadUrl(path);
  }

  // Lire un fichier texte pour l'afficher dans l'application
  async getTextPreview(path: string): Promise<string> {
    return await this.storageService.getTextPreview(path);
  }

  // Lire un document Word pour l'afficher dans l'application
  async getDocxPreview(path: string): Promise<ArrayBuffer> {
    return await this.storageService.getDocxPreview(path);
  }

  // Lire un classeur Excel pour l'afficher dans l'application
  async getSheetPreview(path: string): Promise<SheetPreview> {
    return await this.storageService.getSheetPreview(path);
  }

  // Renommer un fichier ou un dossier
  async renameItem(path: string, newName: string, isDirectory: boolean): Promise<void> {
    return await this.storageService.renameItem(path, newName, isDirectory);
  }

  async moveItem(path: string, destinationFolder: string, isDirectory: boolean): Promise<void> {
    return await this.storageService.moveItem(path, destinationFolder, isDirectory);
  }

  // Obtenir les métadonnées d'un fichier
  async getFileMetadata(path: string): Promise<any> {
    return await this.storageService.getFileMetadata(path);
  }

  // Obtenir l'espace utilisé
  async getTotalUsedSpace(): Promise<number> {
    return await this.storageService.getTotalUsedSpace();
  }

  // Obtenir l'utilisateur actuel
  getCurrentUser(): AuthUser {
    return this.user;
  }
}