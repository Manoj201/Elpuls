import * as ImagePicker from 'expo-image-picker';
import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';

export interface ApplianceScanResult {
  applianceType: string;
  wattsDetected: number | null;
  confidence: 'high' | 'low';
  source: 'label' | 'estimate';
}

export type BillType = 'retailer' | 'grid' | 'combined';

/** Mirrors functions/src/scanElectricityBill.ts. Per-kWh fees excl. VAT; fixed fees kr/month incl. VAT. */
export interface BillScanResult {
  billType: BillType;
  retailerName: string | null;
  gridCompanyName: string | null;
  gridFeeVariableOrePerKwh: number | null;
  gridFeeFixedSekPerMonth: number | null;
  retailerMarkupOrePerKwh: number | null;
  retailerFixedSekPerMonth: number | null;
  /** kWh used in the billing period and its length in days (both may be missing on older servers). */
  consumptionKwh?: number | null;
  periodDays?: number | null;
  confidence: 'high' | 'low';
  /** Fields that look wrong, checked on the server (functions/src/billChecks.ts). Missing on older servers. */
  checks?: { field: BillCheckField; reason: string }[];
}

export type BillCheckField =
  | 'gridFeeVariableOrePerKwh'
  | 'gridFeeFixedSekPerMonth'
  | 'retailerMarkupOrePerKwh'
  | 'retailerFixedSekPerMonth'
  | 'consumption';

export interface PickedImage {
  base64: string;
  mimeType: string;
}

const scanAppliancePhotoCallable = httpsCallable<{ imageBase64: string; mimeType: string }, ApplianceScanResult>(
  functions,
  'scanAppliancePhoto',
);

export async function scanAppliancePhoto(imageBase64: string, mimeType: string): Promise<ApplianceScanResult> {
  const result = await scanAppliancePhotoCallable({ imageBase64, mimeType });
  return result.data;
}

const scanElectricityBillCallable = httpsCallable<{ fileBase64: string; mimeType: string }, BillScanResult>(
  functions,
  'scanElectricityBill',
);

export async function scanElectricityBill(fileBase64: string, mimeType: string): Promise<BillScanResult> {
  const result = await scanElectricityBillCallable({ fileBase64, mimeType });
  return result.data;
}

/**
 * Launches the camera or photo library and returns the picked image as
 * base64 — never written to disk by this app, held only in memory until
 * handed to the scan callable. Returns null if permission was denied or
 * the user canceled, so callers can just check for null rather than
 * threading through separate "denied" vs. "canceled" states.
 */
export async function pickImage(source: 'camera' | 'library'): Promise<PickedImage | null> {
  const permission =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

  if (!permission.granted) {
    return null;
  }

  const options: ImagePicker.ImagePickerOptions = { base64: true, quality: 0.6, mediaTypes: 'images' };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);

  if (result.canceled || !result.assets[0]?.base64) {
    return null;
  }

  return { base64: result.assets[0].base64, mimeType: result.assets[0].mimeType ?? 'image/jpeg' };
}

/**
 * True when the server refused a scan because of the daily limit
 * (functions/src/scanLimit.ts), so the screen can say so instead of
 * "couldn't read the photo".
 */
export function isScanLimitError(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'functions/resource-exhausted';
}
