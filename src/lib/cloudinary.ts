import { v2 as cloudinary } from 'cloudinary';
import { env } from '../env.js';

export type UploadCategory = 'payments' | 'finished' | 'delivery' | 'complaints' | 'logos';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_UPLOAD_FORMATS = 'jpg,jpeg,png,webp';

export type SignedUploadParams = {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  allowedFormats: string;
  maxBytes: number;
};

export function createSignedUploadParams(input: {
  companyId: string;
  category: UploadCategory;
  timestamp?: number;
}): SignedUploadParams {
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  const folder = `arqisya/${input.companyId}/${input.category}`;

  const paramsToSign = {
    timestamp,
    folder,
    allowed_formats: ALLOWED_UPLOAD_FORMATS,
  };

  const apiSecret = env.CLOUDINARY_API_SECRET || 'dev-cloudinary-secret';
  const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);

  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    timestamp,
    signature,
    folder,
    allowedFormats: ALLOWED_UPLOAD_FORMATS,
    maxBytes: MAX_UPLOAD_BYTES,
  };
}
