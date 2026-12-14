// Your set library. Add one object per set.
//   djs:   one name for a solo set, two or more for a b2b (it goes to the B2B section)
//   url:   the normal page URL from YouTube, SoundCloud or Mixcloud; the source is detected from it
//   date, where, notes: optional
//   embed: false   for uploads whose owner blocks outside players (they show an Open link only)
//
// Every link below was checked on 2026-12-14. All come from official channels (Boiler Room, Cercle, The Lot Radio, NTS Radio)
// except the Four Tet Essential Mix, which is a fan reupload on Mixcloud.
window.SETS = [
  // Fred again..
  { title: "Boiler Room: London", djs: ["Fred again.."], url: "https://www.youtube.com/watch?v=c0-hvjV2A5Y", where: "London" },

  // Four Tet
  { title: "Live set, Boiler Room: London", djs: ["Four Tet"], url: "https://www.youtube.com/watch?v=Ca6pjR2TLns", where: "London" },
  { title: "Ray-Ban x Boiler Room 004, SXSW Warehouse", djs: ["Four Tet"], url: "https://www.youtube.com/watch?v=Y6_vG028m2g", date: "2014-03-15", where: "Austin" },
  { title: "Boiler Room London DJ set", djs: ["Four Tet"], url: "https://soundcloud.com/platform/four-tet", where: "London" },
  { title: "BBC Radio 1 Essential Mix", djs: ["Four Tet"], url: "https://www.mixcloud.com/themixfeed/four-tet-bbc-essential-mix/", notes: "Fan reupload" },
  { title: "Ray-Ban x Boiler Room 004, SXSW Warehouse", djs: ["Four Tet"], url: "https://soundcloud.com/platform/four-tet-boiler-room-sxsw", date: "2014-03-15", where: "Austin" },

  // Peggy Gou
  { title: "Cercle at Palais des Beaux-Arts de Lille", djs: ["Peggy Gou"], url: "https://www.youtube.com/watch?v=-UOMvxh4MYU", where: "Lille" },
  { title: "Boiler Room x Dekmantel Festival", djs: ["Peggy Gou"], url: "https://soundcloud.com/platform/peggy-gou", where: "Amsterdam" },
  { title: "Boiler Room: Streaming From Isolation", djs: ["Peggy Gou"], url: "https://soundcloud.com/platform/peggy-gou-isolation", where: "Seoul" },

  // Floating Points
  { title: "5 hour set, Boiler Room: New York", djs: ["Floating Points"], url: "https://www.youtube.com/watch?v=kiy05zewUpg", where: "New York" },

  // B2B
  { title: "Live from Times Square for The Lot Radio", djs: ["Four Tet", "Fred again..", "Skrillex"], url: "https://www.youtube.com/watch?v=ahe9baHOWIg", date: "2023-02-17", where: "New York" },
  { title: "NTS Radio show", djs: ["Floating Points", "Four Tet"], url: "https://www.mixcloud.com/NTSRadio/floating-points-four-tet-14th-may-2018/", date: "2018-05-14", where: "NTS Radio", embed: false },
  { title: "NTS Radio show", djs: ["Floating Points", "Four Tet"], url: "https://www.mixcloud.com/NTSRadio/floating-points-four-tet-16th-march-2017/", date: "2017-03-16", where: "NTS Radio", embed: false },
  { title: "NTS Radio show", djs: ["Floating Points", "Four Tet"], url: "https://www.mixcloud.com/NTSRadio/floating-points-four-tet-21st-june-2016/", date: "2016-06-21", where: "NTS Radio", embed: false },
  { title: "NTS Radio show", djs: ["Floating Points", "Four Tet"], url: "https://www.mixcloud.com/NTSRadio/floating-points-four-tet-8th-december-2014/", date: "2014-12-08", where: "NTS Radio", embed: false }
];
