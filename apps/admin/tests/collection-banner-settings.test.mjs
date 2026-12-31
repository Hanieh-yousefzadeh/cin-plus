import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannerAccept, bannerFileLimit, collectionBannerSettings, compareBannerDimensions, getBannerFormat,
  validateBannerFile } from '../features/homepage/collection-banner-settings.ts';

test('banner recommendations preserve each public image slot’s dimensions and ratio', () => {
  const { marvel, bridgerton } = collectionBannerSettings;
  assert.deepEqual([marvel.width, marvel.height, marvel.ratioWidth, marvel.ratioHeight, marvel.placement], [1152, 896, 9, 7, 'overlay']);
  assert.deepEqual([bridgerton.width, bridgerton.height, bridgerton.ratioWidth, bridgerton.ratioHeight, bridgerton.placement],
    [2566, 790, 1283, 395, 'full-width']);
  for (const settings of Object.values(collectionBannerSettings)) {
    assert.deepEqual(compareBannerDimensions(settings, settings.width, settings.height), {
      sizeDiffers: false, ratioDiffers: false, belowRecommended: false,
    });
  }
});

test('the picker and upload action share the supported formats and exact 5 MB limit', () => {
  assert.equal(bannerFileLimit, 5_000_000);
  assert.deepEqual(bannerAccept.split(','), ['image/jpeg', 'image/png', 'image/webp']);
  for (const type of bannerAccept.split(',')) assert.equal(validateBannerFile({ type, size: bannerFileLimit }), null);
  assert.equal(getBannerFormat('image/webp'), 'WebP');
  assert.equal(validateBannerFile({ type: 'image/png', size: 0 }), 'empty');
  assert.equal(validateBannerFile({ type: 'image/png', size: bannerFileLimit + 1 }), 'size');
  for (const type of ['image/svg+xml', 'image/avif', '', 'toString']) {
    assert.equal(validateBannerFile({ type, size: 1 }), 'format');
  }
});

test('dimension and ratio warnings are independent of upload eligibility', () => {
  assert.deepEqual(compareBannerDimensions(collectionBannerSettings.marvel, 576, 448), {
    sizeDiffers: true, ratioDiffers: false, belowRecommended: true,
  });
  assert.deepEqual(compareBannerDimensions(collectionBannerSettings.bridgerton, 3000, 900), {
    sizeDiffers: true, ratioDiffers: true, belowRecommended: false,
  });
  assert.equal(validateBannerFile({ type: 'image/png', size: 1_000_000 }), null);
});
