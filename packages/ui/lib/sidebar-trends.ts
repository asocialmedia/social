// Interleaves network topics into the trending list without disturbing
// the relative order of existing ASM trending items (hashtags and mentions).
// Keep the top two local rows. With all three external sources present,
// alternate after that so the third source still fits in seven visible rows.
export function weaveTrendingItems<
  Local,
  Network extends { source?: string; type: string },
>(
  asmItems: Local[],
  networkTopics: Network[],
  maxItems = 7
): (Local | Network)[] {
  if (networkTopics.length === 0) {
    return asmItems.slice(0, maxItems);
  }
  if (asmItems.length === 0) {
    return networkTopics.slice(0, maxItems);
  }

  const result: (Local | Network)[] = [];
  let asmIndex = 0;
  let networkIndex = 0;
  const mixed =
    new Set(networkTopics.map((topic) => topic.source ?? topic.type)).size >= 3;

  while (
    result.length < maxItems &&
    (asmIndex < asmItems.length || networkIndex < networkTopics.length)
  ) {
    for (
      let i = 0;
      i < (mixed && networkIndex > 0 ? 1 : 2) &&
      asmIndex < asmItems.length &&
      result.length < maxItems;
      i += 1
    ) {
      const nextAsm = asmItems[asmIndex];
      asmIndex += 1;
      if (nextAsm) {
        result.push(nextAsm);
      }
    }
    if (networkIndex < networkTopics.length && result.length < maxItems) {
      const nextBsky = networkTopics[networkIndex];
      networkIndex += 1;
      if (nextBsky) {
        result.push(nextBsky);
      }
    }
    if (asmIndex >= asmItems.length) {
      while (networkIndex < networkTopics.length && result.length < maxItems) {
        const remainingBsky = networkTopics[networkIndex];
        networkIndex += 1;
        if (remainingBsky) {
          result.push(remainingBsky);
        }
      }
      break;
    }
  }

  return result;
}
