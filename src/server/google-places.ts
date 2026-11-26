import type { DatabaseSync } from 'node:sqlite';
import { saveBusinessContact } from './business-intake.js';
import { normalizeIranianPhone } from './extractor.js';
import type { BusinessContact } from '../shared/types.js';

type PlacesApiResponse = {
  places?: Array<{
    id?: string;
    displayName?: { text?: string };
    formattedAddress?: string;
    nationalPhoneNumber?: string;
    internationalPhoneNumber?: string;
    websiteUri?: string;
    googleMapsUri?: string;
    primaryTypeDisplayName?: { text?: string };
    rating?: number;
    userRatingCount?: number;
    location?: { latitude?: number; longitude?: number };
    regularOpeningHours?: { weekdayDescriptions?: string[] };
  }>;
  error?: { message?: string };
};

export interface PlacesSearchSummary {
  fetched: number;
  saved: number;
  duplicates: number;
  skippedNoPhone: number;
  contacts: BusinessContact[];
}

/** Queries the official Google Places API (New) when the user supplies their own API key. */
export async function searchGooglePlaces(
  db: DatabaseSync,
  apiKey: string,
  query: string,
  city = '',
  maxResultCount = 20,
  fetcher: typeof fetch = fetch,
): Promise<PlacesSearchSummary> {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) throw new Error('ابتدا کلید Google Places API را در تنظیمات ذخیره کن.');
  const cleanQuery = [String(query || '').trim(), String(city || '').replace('کل ایران', '').trim()].filter(Boolean).join(' در ');
  if (cleanQuery.length < 2) throw new Error('عبارت جست‌وجو باید حداقل ۲ نویسه باشد.');

  const count = Math.max(1, Math.min(20, Math.round(maxResultCount)));
  const response = await fetcher('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Goog-Api-Key': cleanKey,
      'X-Goog-FieldMask': [
        'places.id',
        'places.displayName',
        'places.formattedAddress',
        'places.nationalPhoneNumber',
        'places.internationalPhoneNumber',
        'places.websiteUri',
        'places.googleMapsUri',
        'places.primaryTypeDisplayName',
        'places.rating',
        'places.userRatingCount',
        'places.location',
        'places.regularOpeningHours.weekdayDescriptions',
      ].join(','),
    },
    body: JSON.stringify({
      textQuery: cleanQuery,
      languageCode: 'fa',
      regionCode: 'IR',
      maxResultCount: count,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  const payload = (await response.json().catch(() => ({}))) as PlacesApiResponse;
  if (!response.ok) {
    throw new Error(payload.error?.message || `خطای Google Places API (HTTP ${response.status})`);
  }

  const places = Array.isArray(payload.places) ? payload.places : [];
  let saved = 0;
  let duplicates = 0;
  let skippedNoPhone = 0;
  const contacts: BusinessContact[] = [];

  for (const place of places) {
    const rawPhone = place.internationalPhoneNumber || place.nationalPhoneNumber || '';
    const phone = normalizeIranianPhone(rawPhone);
    if (!phone) {
      skippedNoPhone++;
      continue;
    }
    const placeUrl = place.googleMapsUri && place.googleMapsUri.startsWith('https://www.google.com/maps')
      ? place.googleMapsUri
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.displayName?.text || cleanQuery)}&query_place_id=${encodeURIComponent(place.id || '')}`;

    const coords = place.location?.latitude && place.location?.longitude
      ? `${place.location.latitude.toFixed(6)}, ${place.location.longitude.toFixed(6)}`
      : '';

    try {
      const stored = saveBusinessContact(db, {
        source: 'google-maps',
        title: place.displayName?.text || cleanQuery,
        url: placeUrl,
        phone,
        category: place.primaryTypeDisplayName?.text || '',
        address: place.formattedAddress || '',
        city: city.replace('کل ایران', '').trim(),
        website: place.websiteUri || '',
        description: '',
        rating: place.rating ? String(place.rating) : '',
        reviewCount: place.userRatingCount || 0,
        openingHours: (place.regularOpeningHours?.weekdayDescriptions || []).slice(0, 7).join(' | '),
        coordinates: coords,
        contactSource: 'visible-public-business',
        confirmed: true,
      });
      if (stored.duplicate) duplicates++; else saved++;
      contacts.push(stored.contact);
    } catch {
      skippedNoPhone++;
    }
  }

  return { fetched: places.length, saved, duplicates, skippedNoPhone, contacts };
}
