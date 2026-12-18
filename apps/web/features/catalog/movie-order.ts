export const moviePageSize = 24;

const originalMovieIds = [
  '2cb4c57b-7048-40ba-9a8d-2055df9ec8e5', // Arrival
  'bb2cec07-e0ab-46f4-8f0e-41b5161cc1b4', // Bad Apples
  '09293426-7183-4cf6-b0ff-baf5df824b7c', // By Any Means
  'e2dcc892-bc25-4173-86bf-5ea8199ce87c', // Dune: Part Two
  'bc47aebc-9846-4599-967d-9bdda73ea029', // Fuze
  '798ff3cd-e9ea-40b2-b43c-7db2fe510736', // Inception
  '182b04cb-27eb-4ffe-8106-0f89bfb6a8b8', // Interstellar
  'd7397d65-2d06-4277-9a10-a5d13500c100', // Josephine
  '9523d453-1484-407a-bb5d-68d60319fb58', // Knives Out
  '3c9a76ac-d342-4b28-b42a-056b2145d386', // Masters of the Universe
  '1d2ea5e2-6380-49c4-a2ea-debb6323ff38', // Pretty Lethal
  'd7593542-1078-4849-b22a-74c412f8ae76', // Project Hail Mary
  '1d6c573b-954e-4324-bae3-cb96b385c5ef', // Resident Dead
  '2a447e18-6eb7-4601-89c1-c8f5663b35ce', // Sense and Sensibility
  '554da891-7a79-484d-9c1a-40903063a483', // Spider-Man: Brand New Day
  '904655d0-cb1a-4169-94bc-31b92886de23', // The Accountant 2
  'db563880-ed6c-41bc-887e-68ddaddf9067', // The Batman
  '289390dc-6030-4d8c-a399-61df5dadabb8', // The Gorge
  'd585f44e-22b1-4bd6-8a18-bf89302f5346', // The Incomer
  '3bb1ccae-752e-47d6-a83b-57519c066665', // The Legend of Condor Hero: What Is Love
  '164505ef-cf5b-46df-9aed-365c4980681f', // The Odyssey
  'bea159c3-9189-43fc-9804-88bc20cd99bf', // The Swan: Behind the Mirror
  'dfd218bb-0652-4518-9b19-16d2b7d894e9', // Verity
  '1d61e99d-6232-4136-ac88-55c97f93a8c5', // Whalefall
] as const;

export const movieSlots: readonly (string | null)[] = [
  ...originalMovieIds,
  // Batch 1, slots 25–36.
  '6539b558-dbbb-4eba-8313-539b5555e3ba', // sinners
  '54391f6f-5a0e-4029-87d7-bf3e9b707ae9', // the-godfather
  '65d1648a-4379-44d1-b896-f81a266c6d9b', // no-other-choice
  '22f1106d-a08b-475b-8508-24583b7cb6f1', // the-shawshank-redemption
  '66071379-5df7-4622-9486-a447af66d66a', // spider-man-across-the-spider-verse
  '2a8b3055-0cef-4095-a5b0-e03d131e630a', // one-battle-after-another
  '0a70f4b0-9a36-4493-a401-f152573da1d6', // the-secret-agent
  '566da53e-8afa-4983-a4a1-62e0b2fbe248', // black-bag
  '62032e61-c02a-4ca3-9e43-2875f7e5d5bb', // weapons
  'fb1558de-bd5f-43d9-9cd2-cf85c5c913d1', // decision-to-leave
  'b7634186-da17-481d-9f6f-743107b0fa3e', // anatomy-of-a-fall
  '7931cc87-898d-4d90-9693-4490ace8b652', // the-drama
  // Batch 2, slots 37–48.
  'c0b65818-9b7f-4629-a7c8-6247e5e0fc02', // hoppers
  '85ec2a17-0a57-4f86-9e35-a69afcfef3f8', // sentimental-value
  '873f7a6a-2b75-4e35-8a73-8cdb528b7f7e', // hamnet
  'cbdb39e3-1a0c-4f70-8243-77439aff14aa', // train-dreams
  'bb456df4-e770-4b5c-bb37-d56e10be6b56', // f1-the-movie
  '500aadc1-7fd1-490d-bcaf-bebf4f75a9e3', // kpop-demon-hunters
  '6e45b48f-b2a5-4b1b-817e-e04d22558e8c', // marty-supreme
  'a7ed9316-17d1-4375-8105-15ad1206463f', // frankenstein-2025
  '8943962b-a741-4051-beba-f86f7127afb4', // it-was-just-an-accident
  'ff59984e-845d-488c-a0f5-bb7e228b7ccf', // the-wild-robot
  'c5896102-0d42-4332-ae3c-d86b24287913', // a-real-pain
  'e33185b1-aafa-474b-8e68-96621ba54229', // the-substance
  // Batch 3, slots 49–60.
  '181c111d-886e-4306-a9aa-d9579706974f', // oppenheimer
  'c0d9ff24-b3f3-469b-a7be-ee7b6917d095', // past-lives
  'fb9d273f-2904-45bd-83c3-9854ecc08d2c', // the-holdovers
  '3e33c2a4-d15b-4595-b66d-c6992fd52457', // godzilla-minus-one
  'd5986a35-59d0-4162-b90d-2f517b75af3a', // the-boy-and-the-heron
  '94a07ae0-40a0-4130-af28-b2767ce82027', // perfect-days
  'fa82d1c8-a03f-4a1d-a0d6-635119613e34', // the-zone-of-interest
  '95c16e8d-7f27-4685-b8e4-48781b0c5740', // aftersun
  '3718394b-477e-485f-9802-024f1d21678b', // everything-everywhere-all-at-once
  '4023a730-fc21-478f-96eb-119d5aba64f3', // the-banshees-of-inisherin
  '793907fc-cee0-4ce9-9f61-f5dc51e02989', // marcel-the-shell-with-shoes-on
  'b6cb2d38-3b9b-4995-98ee-66c57e6415fe', // the-menu
  // Batch 4, slots 61–72.
  '123e8aaf-9309-4222-81c7-93c131c26029', // drive-my-car
  '92d78c6f-af72-48ef-9301-1bbc35fd46cb', // the-worst-person-in-the-world
  '0675bb00-ad82-4a0a-a18f-f9ead36d9d76', // the-green-knight
  'f505cebd-47b5-41f4-96f0-d4d0472e8a07', // coda
  'b773fa4e-d30c-4521-8855-d713e597ccd9', // the-mitchells-vs-the-machines
  '4d0483cc-65ba-4fd7-99cd-53386c098e0e', // the-father
  '09973581-ad54-4025-8212-c2ec61f1def8', // minari
  'a80ecd0d-ea1f-4017-8fc2-3f5e564dbeee', // soul
  '3adfd84a-c319-42de-a347-6caca19596a6', // another-round
  'a46611ad-3588-4ca0-86d5-d5e28f16f613', // palm-springs
  '2ad5e2c9-6501-421a-b005-8e38f9bfe63b', // all-we-imagine-as-light
  '05619e00-263f-4dbf-928b-12d2c8835eec', // challengers
];

export function accessibleMovieSlots<T extends { id: string }>(
  movies: readonly T[],
  slots: readonly (string | null)[] = movieSlots,
): (T | null)[] {
  const byId = new Map(movies.map(movie => [movie.id, movie]));
  const accessible: (T | null)[] = [];

  for (let offset = 0; offset < slots.length; offset += moviePageSize) {
    const page = slots.slice(offset, offset + moviePageSize)
      .map(id => id === null ? null : byId.get(id) ?? null);
    if (!page.some(movie => movie !== null)) break;

    accessible.push(...page);
    if (page.length < moviePageSize || page.includes(null)) break;
  }

  return accessible;
}
