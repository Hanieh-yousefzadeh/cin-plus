export const homepageCollections = {
  marvel: 'marvel',
  bridgerton: 'bridgerton',
} as const;

export const homepageCollectionOrder = [homepageCollections.marvel, homepageCollections.bridgerton] as const;
