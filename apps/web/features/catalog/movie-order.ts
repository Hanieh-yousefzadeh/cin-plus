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
  // MCU additions, newest theatrical release first.
  '090f5cc8-7cf9-4463-912e-658586ebf106', // avengers-doomsday
  'edb2c4b4-766c-4ee5-85ee-7f8d7aefb4d7', // the-fantastic-four-first-steps
  'c1eead6f-2df0-4801-a93d-e7f2b8de467e', // thunderbolts
  '5cace865-f116-46ed-8076-835190be5f4c', // captain-america-brave-new-world
  'f8cafe7a-ea02-4c8b-b47b-beaaa9d19700', // deadpool-wolverine
  '9135c677-b42d-4302-b736-fd201c4f47d3', // the-marvels
  '193ac5b5-343e-4bc3-9236-debb028447fc', // guardians-of-the-galaxy-vol-3
  '6cbcb671-ef3b-4c32-ba7b-1511353f3fc1', // ant-man-and-the-wasp-quantumania
  '9e7cc3eb-763f-4b96-93f8-6956ae3e9c2f', // black-panther-wakanda-forever
  'bc9a5511-eb66-4843-b0bc-e6fa37a615e4', // thor-love-and-thunder
  'edbc0e96-419b-46e3-9117-48d55325fd1b', // doctor-strange-in-the-multiverse-of-madness
  '7928ba79-ff60-4fd9-9123-a5874d973205', // spider-man-no-way-home
  '4efb7b10-f928-4137-97a1-e1c2be683f9b', // eternals
  '531966e8-423f-484c-90e3-4c8b3792bb43', // shang-chi-and-the-legend-of-the-ten-rings
  '3e7a2541-907d-4350-be82-cadb6d3e2225', // black-widow
  'f6d600e9-c12c-4091-9eb3-cbae63598d19', // spider-man-far-from-home
  '89a36ccf-3ff7-4f70-bed4-212778b5ee84', // avengers-endgame
  '44d3ca1b-8c29-4f2d-a8ff-c1c9ac1e990c', // captain-marvel
  '922438ba-6eb5-479c-b51c-7ea6f9019c3f', // ant-man-and-the-wasp
  '0bf23e3a-b7df-4bfd-a6f3-afda40363e8e', // avengers-infinity-war
  '6a5f1756-7274-40fb-9433-5880ef669491', // black-panther
  '9a3a9f53-10a9-4119-ac1b-3dde6c30a476', // thor-ragnarok
  '2192a6b7-34b9-41e5-b285-3a0512b4e1b5', // spider-man-homecoming
  'd4a82339-1206-440f-b317-a2c6fd2f058e', // guardians-of-the-galaxy-vol-2
  'ce9b1e0d-6d90-4c63-8654-99c3b02c3bb8', // doctor-strange
  '1f857816-ecfc-4510-809b-78a21af49a11', // captain-america-civil-war
  '7da840c1-b35b-4e84-ad34-40979617ab97', // ant-man
  'd5f8b1c4-d476-4a4b-b4b9-1ea02ff8c3ae', // avengers-age-of-ultron
  '7e4b7e18-822b-448b-9611-2317692afa1b', // guardians-of-the-galaxy
  'f765a879-fa52-4a6f-85af-f4a47e118456', // captain-america-the-winter-soldier
  '3c1d782c-99af-4bdd-a91c-fcf327d0beec', // thor-the-dark-world
  '9cd5ddfd-bf5a-4749-9a3c-4be521ec29e9', // iron-man-3
  '9acd4bb9-4812-4ae7-b552-0a88007a35a2', // the-avengers
  '97549971-caa3-4f31-b3c0-a7cb2ed58e30', // captain-america-the-first-avenger
  '1180572f-fc34-4094-a1a6-5d57caa65937', // thor
  'f914bf96-9ab6-4817-8729-e808eb66b51a', // iron-man-2
  'cd6eece9-ac1a-43f0-80d0-856d291f18e9', // the-incredible-hulk
  'b873e340-a714-454e-b347-d1a803251159', // iron-man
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
