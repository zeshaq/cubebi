// Shared by the platform matrix and the agent tool integration test.
export function accessIdentities(GROUP) {
  return [
    { code: 'FA', name: 'finance + country A', user: 5, direct: 0, scope: 'own', masked: false, groups: ['finance'] },
    { code: 'A', name: 'country A without finance', user: 6, direct: 1, scope: 'own', masked: true, groups: [] },
    { code: 'ALL', name: 'all-countries without finance', user: 7, direct: 2, scope: 'all', masked: true, groups: ['all-countries'] },
    { code: 'ALLF', name: 'all-countries + finance', user: 8, direct: 3, scope: 'all', masked: false, groups: ['all-countries', 'finance'] },
    { code: 'FN', name: 'finance without a country', user: 9, direct: 4, scope: 'none', masked: true, groups: ['finance'] },
    { code: 'N', name: 'no group and no country', user: 10, direct: 5, scope: 'none', masked: true, groups: [] },
    { code: 'G', name: 'country A + a made-up group', user: 11, direct: 6, scope: 'own', masked: true, groups: [GROUP] },
    { code: 'NC', name: 'token without cubeCloud', user: null, direct: 7, scope: 'none', masked: true },
    { code: 'GS', name: 'token whose groups is not a list', user: null, direct: 8, scope: 'none', masked: true },
    { code: 'NG', name: 'token with a country and no groups claim', user: null, direct: 9, scope: 'none', masked: true },
  ];
}
