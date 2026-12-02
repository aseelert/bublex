/**
 * Image Upload Hook
 * Business logic for image upload and management
 */
import { useCallback, useState } from 'react';
import { uploadImage, deleteImage, linkImagesToNote } from '../../services/api';

export const useImageUpload = (noteId?: number | null) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUploadImage = useCallback(async (imageData: string) => {
    setUploading(true);
    setError(null);
    try {
      const result = await uploadImage(noteId || null, imageData);
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
      throw err;
    } finally {
      setUploading(false);
    }
  }, [noteId]);

  const handleDeleteImage = useCallback(async (imageId: string) => {
    try {
      await deleteImage(imageId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
      throw err;
    }
  }, []);

  const handleLinkImages = useCallback(async (noteId: number, imageIds: string[]) => {
    try {
      await linkImagesToNote(noteId, imageIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Link failed');
      throw err;
    }
  }, []);

  return {
    uploadImage: handleUploadImage,
    deleteImage: handleDeleteImage,
    linkImages: handleLinkImages,
    uploading,
    error,
  };
};
