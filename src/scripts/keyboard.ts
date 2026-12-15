const platform = (navigator as Navigator & { userAgentData?: { platform: string } })
  .userAgentData?.platform;
export const appleKeyboard = /Mac|iPhone|iPad|iPod/i.test(platform || navigator.userAgent);
