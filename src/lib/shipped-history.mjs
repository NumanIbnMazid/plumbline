/**
 * What versions before `.plumbline/copies.json` wrote, by file.
 *
 * Those versions kept no list, so the only proof that a file is Plumbline's is
 * that its bytes are ones Plumbline shipped under that very name. A name alone
 * proves nothing: the owner can have edited the file, or copied it to another.
 *
 * Made by running the installer of every commit that changed a role, a command,
 * or the installer. It covers a closed past and never needs an addition: newer
 * copies are listed in `copies.json` with their own hash.
 */

/** sha256 of each role file. Tool copies are hashed without their model line, which follows the owner's config. */
export const SHIPPED_ROLES = {
  '.claude/agents/': {
    'debugger.md': [
      '9ea9dcb746c362dd6591260bdc76eeae58c798e6f36cb315a0541d727055cbaa',
      'dbe5c07687000409ff4d8b36c38c5d5468e4e47917e1b36ce10741a890ffd8ec',
    ],
    'explorer.md': [
      '4393056798254eda8b990f3a5884e1002c93ae7322b4f82af6057189cb9b290d',
      'ff786ae283a096f4b1ac7ae8f80f2f55da868b8c60f6dfabf0119775cbd5a1a1',
    ],
    'implementer.md': [
      '6c556c54fc70c4d6971ff17e7f8b7d0c9da04f6beab3c9d4acc94ca3eca974c9',
      '8bcc7f4e43cd1f03de8b0abbd264b64bcc731dafcc7c621f9e4a8fe3c3c8bd9b',
    ],
    'planner.md': [
      '3bfe29bf40472d8a76c1d2a43d7af2bd1456de86ba10745e115ab1195da4b319',
      'e91c9753dfa5e38fd4b2599bbecb63227239df5b2a029e67324ba9f1485e637d',
    ],
    'reviewer.md': [
      '20f3b660a6ad29633e60d29af75226844fa0279564ba9d6557c9ec3bc4aa4dd1',
      'c7e45b306f35f73cd4b4eae20f541e9f15cd1795a1fc2fcc8dbb1dd0ed133b53',
      'da594ff93e146c2b9098fbad82b5be0ba4a25ab1f4c67248513d9567d46a2745',
    ],
    'security-reviewer.md': [
      '524724a500383bb1067ce400585133b47165ff9a72dc56bfdd1e712fcc3f3c9c',
      '8454a0c47cc0d5097252371d93d1e282f15e5054298a30c9d4bee50883a49eb3',
      'eaaafc9e4166058a99d7e315b54fc5e9ee980e6fd6100d188834cedc8ee2e68a',
    ],
    'verifier.md': [
      '23fdb260a8c7e5bca2c59773e0a814be851c0fdab178bbcafacf3fcc201e92e8',
      '84bc085cfd96e541890925c803a2fb1d49dbb3d7c93641fb25d30aa445f5e2ec',
      'e395ae0552323d530354c9e0f5fedabe7ab6f0f35f91ff7f3611f960bfe54f29',
    ],
  },
  '.codex/agents/': {
    'debugger.toml': [
      '0b01803dc17b4c3d290cd2b6f10dbcb2c90100cb651dac8c95190f5cf37c48ec',
      '0e7e706576a206ce605011cbcbc9ff0a59fcc0ef1f6aa7ef31bcf51b62fa81a1',
    ],
    'explorer.toml': [
      '58ae698c4c4b800f3949442a826316993db6523f710bc48aacb11c6556d30464',
      'cd895293e569e0965fda8a0d14ba90136dc4fba76231a4b228740bd88fadff69',
    ],
    'implementer.toml': [
      '99b60dc76b4cf7db3739f99dd0c30534dc58e01e54e95f24157d6f297824d748',
      'b1807e8b1e611ba3890c149aeca72520ae65ac21d0256507b86acedf5a0b2d6d',
    ],
    'planner.toml': [
      '51fc4c63a90514a73fa88fcfde3ecd38d0af72787211ab996889b43d80d42400',
      'f1076b544a701ff474fd9f9df0bb001708c3422b3c1900ca08ea5f5f9b86cb9c',
    ],
    'reviewer.toml': [
      'bc40971a2a7204046d0f3f41b0a0999c60e9063d3ab135684acf9a67c861795c',
      'c9d132381976f91893a4c53e9eab1069844cbd775a08f23b6a27051121ab9672',
    ],
    'security-reviewer.toml': [
      '3e132d70562b188440b5b4ddf45419a7a2d9473dd4695767cf47d5ba14cb1a7e',
      'e1caa1f670966f11313f9cfc2e97414227374fd86bf8508525ca24a51138b787',
    ],
    'verifier.toml': [
      '5a9f877d5618d82380ff6f62760e0304464304f91ab7966b8f68eeca3ba3b970',
      'aaacf6ca799d4f2138c7ef5705dc2447dd3f0d90ace99bd1ffe7855732d37802',
    ],
  },
  '.cursor/agents/': {
    'debugger.md': [
      'af60390984ca724fb7ae87ddea1b212d87ba58022b8485b2a23c77ff7d315a03',
      'dbe5c07687000409ff4d8b36c38c5d5468e4e47917e1b36ce10741a890ffd8ec',
      'e429138396f57ff538a5e788b888e71502dfb0d48e347e3018f2269a7b0c698c',
    ],
    'explorer.md': [
      '7a2d6e0b4724ce295522f016095c61ebd50b7e1a84112996b848f4d8cf75ba1b',
      'aa4152d03e97a6970e691a2ba17ea4274df509a54078378013e95220a4738995',
      'ff786ae283a096f4b1ac7ae8f80f2f55da868b8c60f6dfabf0119775cbd5a1a1',
    ],
    'implementer.md': [
      '0911611723ec4bd73e61823f725a25b5ecac99b1a042cf5dc7c5342d9315da5c',
      'af288d9786c90e32c9b3fb2077f179074db1663e4dd682a1770719b7946efd8d',
    ],
    'planner.md': [
      '750441799ba91eed86df9ee88ac9b2fcd9b224b0888c2dc6848f3ec9b2dcb769',
      'c85433ebf15c8bc130cdcdd96d7b86447c3eaae67055af76a6c9f9dcf5d3bbcd',
      'e91c9753dfa5e38fd4b2599bbecb63227239df5b2a029e67324ba9f1485e637d',
    ],
    'reviewer.md': [
      '20f3b660a6ad29633e60d29af75226844fa0279564ba9d6557c9ec3bc4aa4dd1',
      '6fb77a21e0757567928fe22a7744ab94cc3f72eae284630b8fdf212ec2a54be2',
      '8af7cb1a7729f03761e4be0b4cfae5dc3a6dcc97e470bb196a22ce07089273cd',
    ],
    'security-reviewer.md': [
      '011ff8183d0dcc6a8819c68c47781c90e74efb824a02101093ed4c5872dce28a',
      '524724a500383bb1067ce400585133b47165ff9a72dc56bfdd1e712fcc3f3c9c',
      '97e743359dd0b11b5d6fd8192a0b35af55f11181b6a545b48fcd65b02356c9fd',
    ],
    'verifier.md': [
      '23fdb260a8c7e5bca2c59773e0a814be851c0fdab178bbcafacf3fcc201e92e8',
      '6c88f379b0622d2fe02178e622d961b5258d99907b51a05106a4bd86c03afb53',
      'e7e51d6439d2cbcb9d04de6c601fd081bb22a0e6a9eab5f2839da777eed3a9ac',
    ],
  },
  '.gemini/agents/': {
    'debugger.md': [
      '9ea9dcb746c362dd6591260bdc76eeae58c798e6f36cb315a0541d727055cbaa',
      'dbe5c07687000409ff4d8b36c38c5d5468e4e47917e1b36ce10741a890ffd8ec',
    ],
    'explorer.md': [
      '4393056798254eda8b990f3a5884e1002c93ae7322b4f82af6057189cb9b290d',
      'ff786ae283a096f4b1ac7ae8f80f2f55da868b8c60f6dfabf0119775cbd5a1a1',
    ],
    'implementer.md': [
      '6c556c54fc70c4d6971ff17e7f8b7d0c9da04f6beab3c9d4acc94ca3eca974c9',
      '8bcc7f4e43cd1f03de8b0abbd264b64bcc731dafcc7c621f9e4a8fe3c3c8bd9b',
    ],
    'planner.md': [
      '3bfe29bf40472d8a76c1d2a43d7af2bd1456de86ba10745e115ab1195da4b319',
      'e91c9753dfa5e38fd4b2599bbecb63227239df5b2a029e67324ba9f1485e637d',
    ],
    'reviewer.md': [
      '20f3b660a6ad29633e60d29af75226844fa0279564ba9d6557c9ec3bc4aa4dd1',
      'da594ff93e146c2b9098fbad82b5be0ba4a25ab1f4c67248513d9567d46a2745',
    ],
    'security-reviewer.md': [
      '524724a500383bb1067ce400585133b47165ff9a72dc56bfdd1e712fcc3f3c9c',
      '8454a0c47cc0d5097252371d93d1e282f15e5054298a30c9d4bee50883a49eb3',
    ],
    'verifier.md': [
      '23fdb260a8c7e5bca2c59773e0a814be851c0fdab178bbcafacf3fcc201e92e8',
      '84bc085cfd96e541890925c803a2fb1d49dbb3d7c93641fb25d30aa445f5e2ec',
    ],
  },
  '.plumbline/agents/': {
    'debugger.md': [
      '1cbc47b42ff28bfa62dffef27b1bf81eb1d37cca3d4f1b6dc0546352a0e71516',
      'c61e5a6da559f6ac46f2a94bad2d7fc98953804c02b9cc27658a9fcc92cdd242',
      'dbe5c07687000409ff4d8b36c38c5d5468e4e47917e1b36ce10741a890ffd8ec',
    ],
    'explorer.md': [
      '3f1f3b189ed5ed5d6d72053eaa87e7cf5c69cc9e6e26f15998c22f7da704e21a',
      '4d692d332b200870ae69094b081406cf8f02afd00ad2e97a91d85cbb0c11cb49',
      'ff786ae283a096f4b1ac7ae8f80f2f55da868b8c60f6dfabf0119775cbd5a1a1',
    ],
    'implementer.md': [
      '14d81f91aec56537edcb052974103148b93fef21f96a30dabd15c7ff74a18730',
      '87addd07edb803c5b6f2bf66b423b1dfd8bb49d827536fc68f423f86b7359d3f',
      '8bcc7f4e43cd1f03de8b0abbd264b64bcc731dafcc7c621f9e4a8fe3c3c8bd9b',
    ],
    'orchestrator.md': [
      '33e5c6edce0c3b1d6d6d7ac1c40eb20d6e48e70a38025c27643e31325334775e',
      'f0224873109750a712b69f08ce0685a7ad62888f5fa408818a57512104bbd542',
    ],
    'planner.md': [
      '41ea3a5dd154f75498cf1e3cc817cc11bade3031766cda82c3c571a541db4db8',
      'ba8ada5ea2a007fe2e38e7e3c7245c770a1becf288281955a43f164a84ec9b48',
      'e91c9753dfa5e38fd4b2599bbecb63227239df5b2a029e67324ba9f1485e637d',
    ],
    'reviewer.md': [
      '20f3b660a6ad29633e60d29af75226844fa0279564ba9d6557c9ec3bc4aa4dd1',
      '2f6f620f3bc7f3d7d3761eb58ac4e271fcc1a38ce53d9f3f81a2e9ea2f8f60d5',
      '9dcd287669efd1eb709ba5be868fd6624b2b2c7194f4f28b0b25143744f44fab',
      'e6c96a21520d440820bf79bc96fbe4f9d4af77c0a4c827d1db7bde805d2c886c',
    ],
    'security-reviewer.md': [
      '062e1b9ccdda5bf033dd6ef68619683801d09aa8853b62727f314a85774c937c',
      '524724a500383bb1067ce400585133b47165ff9a72dc56bfdd1e712fcc3f3c9c',
      '53edb81f8651c31941247e393f17dc6f913fa855fc9ed6135c9a12c1b30084e2',
      '892b584ccf55c95e79ff3cd28e42729cb815d30eee50607c2e28c9742f9f2aca',
    ],
    'verifier.md': [
      '23fdb260a8c7e5bca2c59773e0a814be851c0fdab178bbcafacf3fcc201e92e8',
      '8789b709dbe6139ee4fa274a822e2c76fc5995d0dcae1d61c2486520ac2008ed',
      'a48807aff2e1bc68203dcc483697b3b85d30408dbea9a1e3e7a3032cfca31aae',
      'add697a94ca49c0e35b8e15cffb15d200645f4266a17a03cc01a9172e7316793',
    ],
  },
};

/** sha256 of each workflow command file, the same in every folder that held it. */
export const SHIPPED_COMMANDS = {
  'plumb-attention.md': [
    '39720877d1350f420692efe12a849e583b58259cdecb62d1482e952eb5ee10aa',
  ],
  'plumb-attention.toml': [
    'cefa4651e0001e3bf689c613ee921b201c41051ebe9c74fcfdded0a868f318eb',
  ],
  'plumb-check.md': [
    'eaaefbbf9f41d2a50c3b249da516fc0aab46713e20bc9675e3bb50d7ba0338b5',
  ],
  'plumb-check.toml': [
    '630af41cce3bb3cff3bd115b307018744f027864b7dbb8c4e056f55487cca2a7',
  ],
  'plumb-done.md': [
    '80a906dafa7e1b314ec42562a6bf1be191fa291362603767cd8925419ff7fe11',
    'a600aabccc4a5e13530faa0b9083524d60b1922cf9c26208e1ee57cbb0236945',
    'b70edbe2afedf9af5815c13352bf2bbacea832fa3dfb38e7a8f74bcd30e370d4',
  ],
  'plumb-done.toml': [
    'b42bd174de126d980cd12db9de7089465ad202e7bd57c8b62883cab1b2b124f5',
    'dc3b413948ceffda854096c9d217cd03ce55b5b1b210911aca461505e5c6a9c4',
    'e8d736b11caa731b9500ec084408fa2a2620d71d213d68d004da0fbf9ef5f5af',
  ],
  'plumb-resume.md': [
    'a382dfa675d7046c90a688dbf2c8fae42a04adb66dbca38849f4524b087ef5d9',
  ],
  'plumb-resume.toml': [
    '9a2388d1b39b3c42b9d3abe814fafc88048d3167fc939ece8e571cb5b74b57dc',
  ],
  'plumb-run.md': [
    '0098c3e84c69df2d6b5c4f2c9b4e8fef6a48c3cc8e36517440e4b148ae714b10',
  ],
  'plumb-run.toml': [
    '1a01ca0a2920b09b5336c01429a49881880c922771b47dd5a0bbda112b29f9d7',
  ],
  'plumb-status.md': [
    '2b00f51ceac12919caeb7618cfbeace40dc414ff570ec5335d2f754c3b69ed87',
  ],
  'plumb-status.toml': [
    'ca012d3aee7956fe352df26939c14d276887dc74aa559fc1562c94b685beac49',
  ],
};
