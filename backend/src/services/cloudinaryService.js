/**
 * src/services/cloudinaryService.js
 * Wrapper around the Cloudinary v2 SDK.
 * Handles image upload (file path, remote URL) and deletion.
 */

import { v2 as cloudinary } from 'cloudinary';

// Configure once — safe to call multiple times (idempotent)
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true, // always use https URLs
});

/**
 * Upload a local file to Cloudinary.
 *
 * @param {string} filePath  - Absolute or relative path to the file.
 * @param {string} folder    - Cloudinary folder to store the asset in.
 * @returns {Promise<{ url: string, publicId: string }>}
 */
export const uploadImage = async (filePath, folder = 'metabot') => {
  const result = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: 'image',
  });
  return { url: result.secure_url, publicId: result.public_id };
};

/** Upload an in-memory image buffer (e.g. a multipart form upload). */
export const uploadImageBuffer = (buffer, folder = 'metabot') =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
      },
      (error, result) => {
        if (error) return reject(error);
        if (!result?.secure_url || !result?.public_id) {
          return reject(new Error('Cloudinary no devolvió la imagen subida.'));
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      }
    );
    stream.end(buffer);
  });

/** Upload any media buffer (image, video, audio/voice note). */
export const uploadMediaBuffer = (buffer, folder = 'metabot-media') =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'auto' },
      (error, result) => {
        if (error) return reject(error);
        if (!result?.secure_url) {
          return reject(new Error('Cloudinary no devolvió el archivo subido.'));
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          resourceType: result.resource_type,
        });
      }
    );
    stream.end(buffer);
  });

/**
 * Upload an image from a remote URL to Cloudinary.
 * Useful for mirroring Meta media before it expires.
 *
 * @param {string} imageUrl  - Public URL of the remote image.
 * @param {string} folder    - Cloudinary folder to store the asset in.
 * @returns {Promise<{ url: string, publicId: string }>}
 */
export const uploadFromUrl = async (imageUrl, folder = 'metabot') => {
  const result = await cloudinary.uploader.upload(imageUrl, {
    folder,
    resource_type: 'auto',
  });
  return { url: result.secure_url, publicId: result.public_id };
};

/**
 * Delete an asset from Cloudinary by its public_id.
 *
 * @param {string} publicId  - The Cloudinary public_id of the asset.
 * @returns {Promise<object>} - Cloudinary deletion result object.
 */
export const deleteImage = async (publicId) => {
  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: 'image',
  });
  return result;
};
