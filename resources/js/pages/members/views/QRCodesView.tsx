// LAST WORKING IMPLEMENTATION
// import { useState, useEffect, useRef, useCallback, useMemo } from "react";
// import SearchBar from "../../../components/ui/SearchBar";
// import ConfirmDialog from "../../../components/ui/ConfirmDialog";
// import StatusModal from "../../../components/ui/StatusModal";
// import { QRCodeCanvas } from "qrcode.react";
// import { QrCode, Download } from "lucide-react";
// import { useLanguage } from "../../../i18n/LanguageContext";
// import Skeleton from "../../../components/ui/Skeleton";

// export default function QRCodesView({ highlightText, userId, userCode, fullName }: any) {
//   const { t } = useLanguage();
//   const [searchQuery, setSearchQuery] = useState("");
//   const [currentPage, setCurrentPage] = useState(1);
//   // Brief skeleton flash on every page switch, same as Activity Logs --
//   // this list paginates client-side so there's nothing to actually wait
//   // on, but the flash keeps page switches feeling consistent app-wide.
//   const [pageSwitching, setPageSwitching] = useState(false);
//   const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
//   const goToPage = (updater: number | ((p: number) => number)) => {
//     setCurrentPage(updater as any);
//     setPageSwitching(true);
//     if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
//     pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
//   };
//   useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
//   const [allMemberships, setAllMemberships] = useState<any[]>([]);
//   const [loading, setLoading] = useState(true);
//   const [error, setError] = useState<string | null>(null);
//   const itemsPerPage = 6;
//   const qrCodeRef = useRef<HTMLDivElement>(null);
//   const [qrSize, setQrSize] = useState(280);
//   const [downloadError, setDownloadError] = useState<string | null>(null);
//   const [downloadSuccess, setDownloadSuccess] = useState(false);
//   const [showDownloadConfirm, setShowDownloadConfirm] = useState(false);

//   // Handle responsive QR size
//   useEffect(() => {
//     const handleResize = () => {
//       const width = window.innerWidth;
//       let newSize;

//       if (width < 640) {
//         newSize = Math.min(width - 80, 240);
//       } else if (width < 1024) {
//         newSize = Math.min(width - 100, 260);
//       } else {
//         newSize = 280;
//       }

//       setQrSize(Math.max(newSize, 180));
//     };

//     handleResize();
//     window.addEventListener('resize', handleResize);
//     return () => window.removeEventListener('resize', handleResize);
//   }, []);

//   // Fetch user's memberships only once
//   useEffect(() => {
//     if (!userId) return;

//     const fetchMemberships = async () => {
//       setLoading(true);
//       setError(null);

//       try {
//         // Get user's membership IDs
//         const membershipRes = await fetch(`/membership-residents/${userId}?per_page=100`, {
//           credentials: 'include',
//           headers: {
//             'Accept': 'application/json',
//             'X-Requested-With': 'XMLHttpRequest'
//           }
//         });

//         if (!membershipRes.ok) throw new Error(`HTTP ${membershipRes.status}`);
//         const membershipData = await membershipRes.json();
//         const membershipIds = (membershipData.memberships || []).map((m: any) => m.id);

//         // If no memberships, set empty array but continue (QR will still show)
//         if (membershipIds.length === 0) {
//           setAllMemberships([]);
//           setLoading(false);
//           return;
//         }

//         // Fetch all memberships
//         const allMembershipsRes = await fetch(`/api/memberships`, {
//           credentials: 'include',
//           headers: {
//             'Accept': 'application/json',
//             'X-Requested-With': 'XMLHttpRequest'
//           }
//         });

//         if (!allMembershipsRes.ok) throw new Error(`HTTP ${allMembershipsRes.status}`);
//         const allMembershipsData = await allMembershipsRes.json();
//         const allMembershipsList = Array.isArray(allMembershipsData) ? allMembershipsData : (allMembershipsData.data || []);

//         // Filter to user's memberships
//         const userMemberships = allMembershipsList.filter((m: any) =>
//           membershipIds.includes(m.id)
//         );

//         setAllMemberships(userMemberships);

//       } catch (err) {
//         console.error('Failed to fetch memberships:', err);
//         setError(err instanceof Error ? err.message : 'Failed to load memberships');
//       } finally {
//         setLoading(false);
//       }
//     };

//     fetchMemberships();
//   }, [userId]);

//   // Filter memberships based on search query (local filtering, no API call)
//   const filteredMemberships = useMemo(() => {
//     if (!searchQuery.trim()) return allMemberships;
//     const q = searchQuery.toLowerCase();
//     return allMemberships.filter(m =>
//       m.name?.toLowerCase().includes(q)
//     );
//   }, [allMemberships, searchQuery]);

//   // Paginate the filtered results
//   const totalItems = filteredMemberships.length;
//   const totalPages = Math.ceil(totalItems / itemsPerPage);
//   const displayMemberships = useMemo(() => {
//     const startIndex = (currentPage - 1) * itemsPerPage;
//     return filteredMemberships.slice(startIndex, startIndex + itemsPerPage);
//   }, [filteredMemberships, currentPage, itemsPerPage]);

//   // Reset to page 1 when search query changes
//   useEffect(() => {
//     setCurrentPage(1);
//   }, [searchQuery]);

//   const performDownloadQRCode = useCallback(() => {
//     setShowDownloadConfirm(false);

//     if (!qrCodeRef.current) {
//       setDownloadError("QR code container not found");
//       return;
//     }

//     const canvas = qrCodeRef.current.querySelector('canvas');
//     if (!canvas) {
//       setDownloadError("Canvas not found. Please try again.");
//       return;
//     }

//     try {
//       const link = document.createElement('a');
//       link.download = `qr-code-${userCode || 'membership'}.png`;
//       link.href = canvas.toDataURL('image/png', 1.0);
//       link.click();
//       setDownloadSuccess(true);
//     } catch (err) {
//       console.error('Download failed:', err);
//       setDownloadError('Failed to download QR code. Please try again.');
//     }
//   }, [userCode]);

//   // // ✅ FIXED: QR code generates even WITHOUT memberships
//   // const qrData = useMemo(() => {
//   //   // Only require basic user info - memberships are optional
//   //   if (!userId || !userCode || !fullName) return null;

//   //   return JSON.stringify({
//   //     user_id: userId,
//   //     user_code: userCode,
//   //     name: fullName,
//   //     memberships: allMemberships.map((m: any) => m.name),
//   //     timestamp: Date.now()
//   //   });
//   // }, [userId, userCode, fullName, allMemberships]);


//   /*NEW DATA STRUCTURE*/
//   const qrData = useMemo(() => {
//     // Keep: user_id, user_code, name
//     // Removed: memberships, timestamp
//     if (!userId || !userCode || !fullName) return null;

//     return JSON.stringify({
//       user_id: userId,
//       user_code: userCode,
//       name: fullName
//     });
//   }, [userId, userCode, fullName]);

//   // Loading state
//   if (loading) {
//     return (
//       <div className="-m-3 sm:-m-5 min-h-[calc(100dvh-73px)] bg-[#0A0E1A] p-4 sm:p-8 space-y-6">
//         <div className="space-y-2">
//           <Skeleton className="h-8 w-64" />
//           <Skeleton className="h-4 w-48" />
//         </div>
//         <Skeleton className="h-64 rounded-2xl" />
//         <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
//           <Skeleton className="h-28 rounded-2xl" />
//           <Skeleton className="h-28 rounded-2xl" />
//         </div>
//       </div>
//     );
//   }

//   // Error state
//   if (error) {
//     return (
//       <div className="-m-3 sm:-m-5 min-h-[calc(100dvh-73px)] bg-[#0A0E1A] p-5">
//         <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 text-red-400">
//           <p className="font-semibold">{t("errorLabel")}</p>
//           <p className="text-sm mt-1">{error}</p>
//           <button
//             onClick={() => window.location.reload()}
//             className="text-sm underline hover:text-red-300 mt-2"
//           >
//             {t("retry")}
//           </button>
//         </div>
//       </div>
//     );
//   }

//   return (
//     <div className="-m-3 sm:-m-5 min-h-[calc(100dvh-73px)] bg-[#0A0E1A] h-[calc(100dvh-73px)] p-4 sm:p-8 flex flex-col">
//       {/* Fixed Header - Never scrolls */}
//       <div className="flex-shrink-0 px-2 sm:px-3 pt-2 z-10">
//         <div className="max-w-6xl pb-4 border-b border-white/10">
//           <h1 className="text-3xl sm:text-4xl font-black text-white">
//             {t("myQrAndMemberships")}
//           </h1>
//           <p className="mt-1 text-sm text-white/50">
//             {t("qrPageSubtitle")}
//           </p>

//           {allMemberships.length > 0 && (
//             <div className="mt-4">
//               <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
//                 <SearchBar
//                   value={searchQuery}
//                   onChange={setSearchQuery}
//                   placeholder={t("searchMembershipsPlaceholder")}
//                   dark
//                 />
//               </div>
//               <p className="mt-2 text-xs text-white/40">
//                 {totalItems} {t("membershipsFoundCount")} — {t("showingLabel")} {itemsPerPage} {t("perPage")}
//               </p>
//             </div>
//           )}

//           {/* Pagination - ← 1 → */}
//           <div className="flex justify-end mt-4">
//             {totalPages > 1 && (
//               <div className="flex items-center gap-2">
//                 <button
//                   onClick={() => goToPage(p => Math.max(1, p - 1))}
//                   disabled={currentPage === 1}
//                   className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
//                 >
//                   ←
//                 </button>

//                 <span className="h-8 w-8 rounded-full bg-gold-400 text-[#08130F] shadow-sm flex items-center justify-center text-sm font-bold">
//                   {currentPage}
//                 </span>

//                 <button
//                   onClick={() => goToPage(p => Math.min(totalPages, p + 1))}
//                   disabled={currentPage === totalPages}
//                   className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95"
//                 >
//                   →
//                 </button>
//               </div>
//             )}
//           </div>
//         </div>
//       </div>

//       {/* Scrollable Content Area - Only memberships scroll */}
//       <div className="flex-1 overflow-y-auto px-2 sm:px-3 mt-5 pb-4">
//         <div className="max-w-6xl">
//           <div className="flex flex-col lg:flex-row gap-4">

//             {/* LEFT COLUMN - QR CODE SECTION */}
//             <div className="w-full lg:w-[360px] lg:shrink-0">
//               <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-4 sm:p-6 shadow-lg lg:sticky lg:top-24 overflow-hidden">
//                 <p className="text-center mb-4 text-white/50 text-sm">
//                   {t("scanAtEvents")}
//                 </p>
//                 <div className="text-center">
//                   <div className="flex justify-center overflow-x-auto">
//                     <div ref={qrCodeRef} className="flex justify-center items-center">
//                       {/* QR itself stays on a plain white card -- scanners
//                           read a light-background/dark-module code far more
//                           reliably, so this one surface is intentionally not
//                           dark-themed. */}
//                       <div className="bg-white p-2 rounded-2xl shadow-sm border border-white/10 inline-flex">
//                         {qrData ? (
//                           <QRCodeCanvas
//                             value={qrData}
//                             size={qrSize}
//                             level="H"
//                             bgColor="#ffffff"
//                             fgColor="#052e16"
//                             includeMargin={true}
//                           />
//                         ) : (
//                           <div className="text-center py-8 px-4">
//                             <QrCode className="mx-auto mb-3 text-gray-300" size={48} />
//                             <p className="text-gray-500 text-sm">{t("unableToGenerateQr")}</p>
//                             <p className="text-gray-400 text-xs mt-1">{t("pleaseLoggedIn")}</p>
//                           </div>
//                         )}
//                       </div>
//                     </div>
//                   </div>

//                   <div className="mt-6">
//                     <button
//                       onClick={() => setShowDownloadConfirm(true)}
//                       disabled={!qrData}
//                       className={`font-semibold py-3 px-6 rounded-full transition-colors duration-300 shadow-md w-full max-w-[280px] mx-auto block ${
//                         qrData
//                           ? 'bg-gold-400 hover:bg-gold-300 text-[#08130F] cursor-pointer'
//                           : 'bg-white/10 text-white/30 cursor-not-allowed'
//                       }`}
//                     >
//                       <svg
//                         className="inline-block w-5 h-5 mr-2 -mt-1"
//                         fill="none"
//                         stroke="currentColor"
//                         viewBox="0 0 24 24"
//                         xmlns="http://www.w3.org/2000/svg"
//                       >
//                         <path
//                           strokeLinecap="round"
//                           strokeLinejoin="round"
//                           strokeWidth={2}
//                           d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
//                         />
//                       </svg>
//                       {t("downloadQrCode")}
//                     </button>
//                   </div>
//                 </div>
//               </div>
//             </div>

//             {/* RIGHT COLUMN - MEMBERSHIP CARDS */}
//             <div className="w-full lg:flex-1 lg:min-w-0">
//               {pageSwitching ? (
//                 <div className="grid gap-4 justify-start grid-cols-1 sm:[grid-template-columns:repeat(auto-fit,minmax(260px,340px))]">
//                   {Array.from({ length: 2 }).map((_, i) => (
//                     <Skeleton key={i} className="h-28 rounded-3xl" />
//                   ))}
//                 </div>
//               ) : allMemberships.length === 0 ? (
//                 <div className="flex flex-col items-center justify-center h-96 bg-white/[0.04] rounded-xl border border-white/10">
//                   <svg className="w-24 h-24 text-white/15 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
//                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
//                   </svg>
//                   <h3 className="text-xl font-semibold text-white/70 mb-2">{t("noMembershipsYet")}</h3>
//                   <p className="text-white/40 text-center max-w-md">
//                     {t("noMembershipsBody")}
//                   </p>
//                   <div className="mt-6 text-sm text-white/50 bg-white/[0.05] px-4 py-2 rounded-lg">
//                     {t("needAssistance")}
//                   </div>
//                 </div>
//               ) : displayMemberships.length === 0 && searchQuery ? (
//                 <div className="flex flex-col items-center justify-center h-64 bg-white/[0.04] rounded-xl border border-white/10">
//                   <svg className="w-16 h-16 text-white/15 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
//                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
//                   </svg>
//                   <p className="text-white/50 text-lg italic">{t("noMatchingMemberships")}</p>
//                   <p className="text-white/30 text-sm mt-1">{t("tryDifferentSearch")}</p>
//                 </div>
//               ) : (
//                 <div className="grid gap-4 justify-start grid-cols-1 sm:[grid-template-columns:repeat(auto-fit,minmax(260px,340px))]">
//                   {displayMemberships.map((m: any) => (
//                     <div
//                       key={m.id}
//                       className="rounded-3xl border border-white/10 bg-white/[0.04] overflow-hidden hover:bg-white/[0.06] transition-all duration-300 w-full"
//                     >
//                       <div className="h-1.5 bg-gradient-to-r from-gold-400 via-[#E8B84A] to-[#4FBEB0]"></div>
//                       <div className="p-8">
//                         <div>
//                           <h2 className="text-lg font-bold text-white break-words">
//                             {highlightText(m.name, searchQuery)}
//                           </h2>
//                           {m.description && (
//                             <p className="text-sm text-white/50 mt-2 break-words">
//                               {highlightText(m.description, searchQuery)}
//                             </p>
//                           )}
//                         </div>
//                       </div>
//                     </div>
//                   ))}
//                 </div>
//               )}
//             </div>
//           </div>
//         </div>
//       </div>

//       <ConfirmDialog
//         open={showDownloadConfirm}
//         icon={<Download size={40} />}
//         title={t("confirmDownloadQrTitle")}
//         body={t("confirmDownloadQrBody")}
//         cancelLabel={t("cancelLabel")}
//         confirmLabel={t("yesDownload")}
//         onCancel={() => setShowDownloadConfirm(false)}
//         onConfirm={performDownloadQRCode}
//         tone="brand"
//       />

//       <StatusModal open={!!downloadError} type="error" title={t("errorTitle")} message={downloadError || ""} okLabel={t("okLabel")} onClose={() => setDownloadError(null)} />
//       <StatusModal open={downloadSuccess} type="success" title={t("successTitle")} message={t("qrCodeDownloadedSuccess")} okLabel={t("okLabel")} onClose={() => setDownloadSuccess(false)} />
//     </div>
//   );
// }

//LAST WORKING IMPLEMENTATION
// import { useState, useEffect, useRef, useCallback, useMemo } from "react";
// import SearchBar from "../../../components/ui/SearchBar";
// import ConfirmDialog from "../../../components/ui/ConfirmDialog";
// import StatusModal from "../../../components/ui/StatusModal";
// import { QRCodeCanvas } from "qrcode.react";
// import { QrCode, Download } from "lucide-react";
// import { useLanguage } from "../../../i18n/LanguageContext";
// import Skeleton from "../../../components/ui/Skeleton";
// import { tc } from "../../../lib/contentTranslations";

// export default function QRCodesView({ highlightText, userId, userCode, fullName }: any) {
//   const { t, language } = useLanguage();
//   const [searchQuery, setSearchQuery] = useState("");
//   const [currentPage, setCurrentPage] = useState(1);
//   const [pageSwitching, setPageSwitching] = useState(false);
//   const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
//   const goToPage = (updater: number | ((p: number) => number)) => {
//     setCurrentPage(updater as any);
//     setPageSwitching(true);
//     if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
//     pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
//   };
//   useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
//   const [allMemberships, setAllMemberships] = useState<any[]>([]);
//   const [loading, setLoading] = useState(true);
//   const [error, setError] = useState<string | null>(null);
//   // Fixed 6 per page = 2 columns × 3 rows on desktop.
//   const itemsPerPage = 2;
//   // Ref points at the QR-only wrapper (the canvas source), NOT the whole
//   // ID card -- the download uses this canvas to render a purpose-built
//   // ID-card layout on an offscreen <canvas>, not a screenshot of the DOM.
//   const qrCodeRef = useRef<HTMLDivElement>(null);
//   const [qrSize, setQrSize] = useState(180);
//   const [downloadError, setDownloadError] = useState<string | null>(null);
//   const [downloadSuccess, setDownloadSuccess] = useState(false);
//   const [showDownloadConfirm, setShowDownloadConfirm] = useState(false);

//   useEffect(() => {
//     const handleResize = () => {
//       const width = window.innerWidth;
//       let newSize;
//       if (width < 640) newSize = 120;
//       else if (width < 1024) newSize = 150;
//       else newSize = 180;
//       setQrSize(newSize);
//     };
//     handleResize();
//     window.addEventListener('resize', handleResize);
//     return () => window.removeEventListener('resize', handleResize);
//   }, []);

//   useEffect(() => {
//     if (!userId) return;
//     const fetchMemberships = async () => {
//       setLoading(true);
//       setError(null);
//       try {
//         const membershipRes = await fetch(`/membership-residents/${userId}?per_page=100`, {
//           credentials: 'include', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
//         });
//         if (!membershipRes.ok) throw new Error(`HTTP ${membershipRes.status}`);
//         const membershipData = await membershipRes.json();
//         const membershipIds = (membershipData.memberships || []).map((m: any) => m.id);
//         if (membershipIds.length === 0) { setAllMemberships([]); setLoading(false); return; }

//         const allMembershipsRes = await fetch(`/api/memberships`, {
//           credentials: 'include', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
//         });
//         if (!allMembershipsRes.ok) throw new Error(`HTTP ${allMembershipsRes.status}`);
//         const allMembershipsData = await allMembershipsRes.json();
//         const allMembershipsList = Array.isArray(allMembershipsData) ? allMembershipsData : (allMembershipsData.data || []);
//         setAllMemberships(allMembershipsList.filter((m: any) => membershipIds.includes(m.id)));
//       } catch (err) {
//         console.error('Failed to fetch memberships:', err);
//         setError(err instanceof Error ? err.message : 'Failed to load memberships');
//       } finally { setLoading(false); }
//     };
//     fetchMemberships();
//   }, [userId]);

//   const filteredMemberships = useMemo(() => {
//     if (!searchQuery.trim()) return allMemberships;
//     const q = searchQuery.toLowerCase();
//     return allMemberships.filter(m => m.name?.toLowerCase().includes(q));
//   }, [allMemberships, searchQuery]);

//   const totalItems = filteredMemberships.length;
//   const totalPages = Math.ceil(totalItems / itemsPerPage);
//   const displayMemberships = useMemo(() => {
//     const startIndex = (currentPage - 1) * itemsPerPage;
//     return filteredMemberships.slice(startIndex, startIndex + itemsPerPage);
//   }, [filteredMemberships, currentPage, itemsPerPage]);

//   useEffect(() => { setCurrentPage(1); }, [searchQuery]);

//   // ─────────────────────────────────────────────────────────────
//   // Download the QR as a proper, purpose-built ID card PNG --
//   // NOT a screenshot of the DOM. Renders a fixed 720×300 card on
//   // an offscreen canvas: QR on the left in a white rounded box,
//   // resident name + user code + hint on the right, dark navy
//   // background matching the app, thin rounded border around it.
//   // ─────────────────────────────────────────────────────────────
//   const performDownloadQRCode = useCallback(() => {
//     setShowDownloadConfirm(false);

//     // Grab the source QR canvas from the visible page (the QRCodeCanvas
//     // component renders an actual <canvas> element under the hood).
//     const qrCanvasEl = qrCodeRef.current?.querySelector("canvas") as HTMLCanvasElement | null;
//     if (!qrCanvasEl) {
//       setDownloadError("QR code not ready. Please try again.");
//       return;
//     }

//     const CARD_W = 720;
//     const CARD_H = 300;
//     const PADDING = 28;
//     const BORDER_R = 24;

//     const out = document.createElement("canvas");
//     out.width = CARD_W;
//     out.height = CARD_H;
//     const ctx = out.getContext("2d");
//     if (!ctx) {
//       setDownloadError("Could not create the image.");
//       return;
//     }

//     // ── Background ───────────────────────────────────────────────
//     ctx.fillStyle = "#0A0E1A";
//     ctx.fillRect(0, 0, CARD_W, CARD_H);

//     // ── Rounded border ───────────────────────────────────────────
//     ctx.strokeStyle = "rgba(255,255,255,0.18)";
//     ctx.lineWidth = 2;
//     ctx.beginPath();
//     ctx.moveTo(BORDER_R, 1);
//     ctx.lineTo(CARD_W - BORDER_R, 1);
//     ctx.quadraticCurveTo(CARD_W - 1, 1, CARD_W - 1, BORDER_R);
//     ctx.lineTo(CARD_W - 1, CARD_H - BORDER_R);
//     ctx.quadraticCurveTo(CARD_W - 1, CARD_H - 1, CARD_W - BORDER_R, CARD_H - 1);
//     ctx.lineTo(BORDER_R, CARD_H - 1);
//     ctx.quadraticCurveTo(1, CARD_H - 1, 1, CARD_H - BORDER_R);
//     ctx.lineTo(1, BORDER_R);
//     ctx.quadraticCurveTo(1, 1, BORDER_R, 1);
//     ctx.closePath();
//     ctx.stroke();

//     // ── QR inside a white rounded box, left side ─────────────────
//     const QR_BOX = 220;
//     const QR_INNER_PAD = 12;
//     const qrBoxX = PADDING;
//     const qrBoxY = (CARD_H - QR_BOX) / 2;

//     const boxR = 18;
//     ctx.fillStyle = "#FFFFFF";
//     ctx.beginPath();
//     ctx.moveTo(qrBoxX + boxR, qrBoxY);
//     ctx.lineTo(qrBoxX + QR_BOX - boxR, qrBoxY);
//     ctx.quadraticCurveTo(qrBoxX + QR_BOX, qrBoxY, qrBoxX + QR_BOX, qrBoxY + boxR);
//     ctx.lineTo(qrBoxX + QR_BOX, qrBoxY + QR_BOX - boxR);
//     ctx.quadraticCurveTo(qrBoxX + QR_BOX, qrBoxY + QR_BOX, qrBoxX + QR_BOX - boxR, qrBoxY + QR_BOX);
//     ctx.lineTo(qrBoxX + boxR, qrBoxY + QR_BOX);
//     ctx.quadraticCurveTo(qrBoxX, qrBoxY + QR_BOX, qrBoxX, qrBoxY + QR_BOX - boxR);
//     ctx.lineTo(qrBoxX, qrBoxY + boxR);
//     ctx.quadraticCurveTo(qrBoxX, qrBoxY, qrBoxX + boxR, qrBoxY);
//     ctx.closePath();
//     ctx.fill();

//     // Draw the source QR canvas inside the white box, preserving aspect
//     ctx.drawImage(
//       qrCanvasEl,
//       qrBoxX + QR_INNER_PAD,
//       qrBoxY + QR_INNER_PAD,
//       QR_BOX - QR_INNER_PAD * 2,
//       QR_BOX - QR_INNER_PAD * 2
//     );

//     // ── Text block on the right ──────────────────────────────────
//     const textX = qrBoxX + QR_BOX + 32;
//     const textMaxW = CARD_W - textX - PADDING;

//     // Small uppercase label
//     ctx.fillStyle = "rgba(255,255,255,0.45)";
//     ctx.font = "700 12px sans-serif";
//     ctx.textBaseline = "top";
//     ctx.fillText("MEMBER", textX, 62);

//     // Full name (with simple truncation if it's very long)
//     ctx.fillStyle = "#FFFFFF";
//     ctx.font = "800 30px sans-serif";
//     let displayName = fullName || "—";
//     while (ctx.measureText(displayName).width > textMaxW && displayName.length > 3) {
//       displayName = displayName.slice(0, -2) + "…";
//     }
//     ctx.fillText(displayName, textX, 84);

//     // User code
//     ctx.fillStyle = "rgba(255,255,255,0.6)";
//     ctx.font = "600 18px monospace";
//     ctx.fillText(userCode || "—", textX, 130);

//     // Small accent divider
//     ctx.strokeStyle = "rgba(232,184,74,0.6)"; // gold
//     ctx.lineWidth = 2;
//     ctx.beginPath();
//     ctx.moveTo(textX, 168);
//     ctx.lineTo(textX + 44, 168);
//     ctx.stroke();

//     // Footer hint (wrapped if needed)
//     ctx.fillStyle = "rgba(255,255,255,0.4)";
//     ctx.font = "500 13px sans-serif";
//     const hintLine1 = "Scan this QR code at barangay";
//     const hintLine2 = "events to check in.";
//     ctx.fillText(hintLine1, textX, 186);
//     ctx.fillText(hintLine2, textX, 206);

//     // Small "Piao Connect" attribution bottom-right
//     ctx.fillStyle = "rgba(125,216,203,0.7)"; // teal
//     ctx.font = "700 11px sans-serif";
//     const brandText = "PIAO CONNECT";
//     const brandW = ctx.measureText(brandText).width;
//     ctx.fillText(brandText, CARD_W - PADDING - brandW, CARD_H - 34);

//     // ── Save ─────────────────────────────────────────────────────
//     try {
//       const link = document.createElement("a");
//       link.download = `qr-id-${userCode || "member"}.png`;
//       link.href = out.toDataURL("image/png", 1.0);
//       link.click();
//       setDownloadSuccess(true);
//     } catch (err) {
//       console.error("Download failed:", err);
//       setDownloadError("Failed to download QR ID. Please try again.");
//     }
//   }, [userCode, fullName]);

//   const qrData = useMemo(() => {
//     if (!userId || !userCode || !fullName) return null;
//     return JSON.stringify({ user_id: userId, user_code: userCode, name: fullName });
//   }, [userId, userCode, fullName]);

//   if (loading) {
//     return (
//       <div className="h-full bg-[#0A0E1A] p-4 sm:p-8 space-y-6">
//         <div className="space-y-2">
//           <Skeleton className="h-8 w-64" />
//           <Skeleton className="h-4 w-48" />
//         </div>
//         <Skeleton className="h-64 rounded-2xl" />
//         <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
//           <Skeleton className="h-28 rounded-2xl" />
//           <Skeleton className="h-28 rounded-2xl" />
//         </div>
//       </div>
//     );
//   }

//   if (error) {
//     return (
//       <div className="h-full bg-[#0A0E1A] p-5">
//         <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 text-red-400">
//           <p className="font-semibold">{t("errorLabel")}</p>
//           <p className="text-sm mt-1">{error}</p>
//           <button onClick={() => window.location.reload()} className="text-sm underline hover:text-red-300 mt-2">{t("retry")}</button>
//         </div>
//       </div>
//     );
//   }

//   return (
//     <div className="h-full dash-canvas p-4 sm:p-8 flex flex-col">
//       {/* Fixed Header -- title on the left, compact QR ID badge on the
//           right, then search + pagination underneath. The QR badge is
//           inline (not a big hero block) so the whole thing reads like a
//           compact ID strip, not a splash screen. */}
//       <div className="flex-shrink-0 pt-2 pb-4">
//         <div className="flex flex-col lg:flex-row gap-5 lg:items-start">

//           {/* LEFT: title + search + pagination */}
//           <div className="flex-1 min-w-0">
//             <h1 className="text-3xl sm:text-4xl font-black text-white">{t("myQrAndMemberships")}</h1>
//             <p className="mt-1 text-sm text-white/50">{t("qrPageSubtitle")}</p>

//             {allMemberships.length > 0 && (
//               <div className="mt-4">
//                 <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
//                   <SearchBar
//                     value={searchQuery}
//                     onChange={setSearchQuery}
//                     placeholder={t("searchMembershipsPlaceholder")}
//                     dark
//                   />
//                 </div>
//                 <p className="mt-2 text-xs text-white/40">
//                   {totalItems} {t("membershipsFoundCount")} — {t("showingLabel")} {itemsPerPage} {t("perPage")}
//                 </p>
//               </div>
//             )}

//             {/* PAGINATION — stays pinned in the fixed header */}
//             <div className="flex justify-end mt-4">
//               {totalPages > 1 && (
//                 <div className="flex items-center gap-2">
//                   <button onClick={() => goToPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}
//                     className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95">←</button>
//                   <span className="h-8 w-8 rounded-full bg-gold-400 text-[#08130F] shadow-sm flex items-center justify-center text-sm font-bold">{currentPage}</span>
//                   <button onClick={() => goToPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}
//                     className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all active:scale-95">→</button>
//                 </div>
//               )}
//             </div>
//           </div>

//           {/* RIGHT: compact QR ID badge card. The `qrCodeRef` wraps ONLY
//               the QR box, so `performDownloadQRCode` can pull the source
//               <canvas> out of the page to compose the printed ID card. */}
//           <div className="w-full lg:w-auto shrink-0">
//             <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex items-center gap-4">
//               <div ref={qrCodeRef} className="shrink-0">
//                 <div className="bg-white p-2 rounded-xl shadow-sm border border-white/10 inline-flex">
//                   {qrData ? (
//                     <QRCodeCanvas
//                       value={qrData}
//                       size={qrSize}
//                       level="H"
//                       bgColor="#ffffff"
//                       fgColor="#052e16"
//                       includeMargin={false}
//                     />
//                   ) : (
//                     <div className="flex flex-col items-center justify-center" style={{ width: qrSize, height: qrSize }}>
//                       <QrCode className="text-gray-300" size={32} />
//                       <p className="text-gray-400 text-[11px] mt-1 text-center px-1">{t("unableToGenerateQr")}</p>
//                     </div>
//                   )}
//                 </div>
//               </div>
//               <div className="min-w-0">
//                 <p className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
//                   {t("memberRole")}
//                 </p>
//                 <p className="text-base font-bold text-white truncate">{fullName || "—"}</p>
//                 <p className="text-xs text-white/50 font-mono">{userCode || "—"}</p>
//                 <button
//                   onClick={() => setShowDownloadConfirm(true)}
//                   disabled={!qrData}
//                   className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
//                     qrData
//                       ? 'bg-gold-400 hover:bg-gold-300 text-[#08130F] cursor-pointer'
//                       : 'bg-white/10 text-white/30 cursor-not-allowed'
//                   }`}
//                 >
//                   <Download className="h-3.5 w-3.5" />
//                   {t("downloadQrCode")}
//                 </button>
//               </div>
//             </div>
//           </div>
//         </div>
//       </div>

//       {/* Scrollable body -- uniform 2 × 3 grid of membership cards. */}
//       <div className="flex-1 overflow-y-auto min-h-0 mt-2 pb-4">
//         {pageSwitching ? (
//           <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
//             {Array.from({ length: 6 }).map((_, i) => (
//               <Skeleton key={i} className="h-32 rounded-3xl" />
//             ))}
//           </div>
//         ) : allMemberships.length === 0 ? (
//           <div className="flex flex-col items-center justify-center h-96 bg-white/[0.04] rounded-xl border border-white/10">
//             <svg className="w-24 h-24 text-white/15 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
//               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
//             </svg>
//             <h3 className="text-xl font-semibold text-white/70 mb-2">{t("noMembershipsYet")}</h3>
//             <p className="text-white/40 text-center max-w-md italic">{t("noMembershipsBody")}</p>
//             <div className="mt-6 text-sm text-white/50 bg-white/[0.05] px-4 py-2 rounded-lg">{t("needAssistance")}</div>
//           </div>
//         ) : displayMemberships.length === 0 && searchQuery ? (
//           <div className="flex flex-col items-center justify-center h-64 bg-white/[0.04] rounded-xl border border-white/10">
//             <svg className="w-16 h-16 text-white/15 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
//               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
//             </svg>
//             <p className="text-white/50 text-lg italic">{t("noMatchingMemberships")}</p>
//             <p className="text-white/30 text-sm mt-1">{t("tryDifferentSearch")}</p>
//           </div>
//         ) : (
//           <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
//             {displayMemberships.map((m: any) => (
//               <div
//                 key={m.id}
//                 className="rounded-2xl border border-white/10 bg-white/[0.04] overflow-hidden hover:bg-white/[0.06] transition-all duration-200 flex flex-col min-h-[128px]"
//               >
//                 <div className="h-1.5 bg-gradient-to-r from-gold-400 via-[#E8B84A] to-[#4FBEB0]" />
//                 <div className="p-5 flex-1 flex flex-col justify-center">
//                   <h2 className="text-base font-bold text-white break-words">
//                     {highlightText(tc(m.name, language as any), searchQuery)}
//                   </h2>
//                   {m.description && (
//                     <p className="text-sm text-white/50 mt-2 break-words line-clamp-2">
//                       {highlightText(tc(m.description, language as any), searchQuery)}
//                     </p>
//                   )}
//                 </div>
//               </div>
//             ))}
//           </div>
//         )}
//       </div>

//       <ConfirmDialog
//         open={showDownloadConfirm}
//         icon={<Download size={40} />}
//         title={t("confirmDownloadQrTitle")}
//         body={t("confirmDownloadQrBody")}
//         cancelLabel={t("cancelLabel")}
//         confirmLabel={t("yesDownload")}
//         onCancel={() => setShowDownloadConfirm(false)}
//         onConfirm={performDownloadQRCode}
//         tone="brand"
//       />

//       <StatusModal open={!!downloadError} type="error" title={t("errorTitle")} message={downloadError || ""} okLabel={t("okLabel")} onClose={() => setDownloadError(null)} />
//       <StatusModal open={downloadSuccess} type="success" title={t("successTitle")} message={t("qrCodeDownloadedSuccess")} okLabel={t("okLabel")} onClose={() => setDownloadSuccess(false)} />
//     </div>
//   );
// }

import Portal from "../../../components/ui/Portal";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import SearchBar from "../../../components/ui/SearchBar";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import StatusModal from "../../../components/ui/StatusModal";
import { QRCodeCanvas } from "qrcode.react";
import { QrCode, Download, BadgeCheck, Search, X } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";
import Skeleton from "../../../components/ui/Skeleton";
import { tc } from "../../../lib/contentTranslations";
import { renderMemberIdCard, renderMemberIdCardSides } from "../../../lib/memberIdCard";
import IdCardFlip from "../../../components/ui/IdCardFlip";
import { useBarangayOfficials } from "../../../lib/barangayOfficials";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import { MailBottomNav } from "../../../components/ui/MailUI";

export default function QRCodesView({ highlightText, userId, userCode, fullName, forceSkeleton = false }: any) {
  const { t, language } = useLanguage();
  // Barangay Captain printed on the back of the ID card (set under Residents -> Barangay Position).
  const captainName = useBarangayOfficials().captain?.name ?? "";
  // Phones: the page is split into two tabs (like the staff pages) instead of one long page under a title card.
  const [phoneTab, setPhoneTab] = useState<"qr" | "memberships">("qr");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const filterSwitching = useFilterSwitching([searchQuery]);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    setCurrentPage(updater as any);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  const [allMemberships, setAllMemberships] = useState<any[]>([]);
  const [loading, setLoading] = useCappedLoading(true);
  const [error, setError] = useState<string | null>(null);
  const itemsPerPage = 6;
  const qrCodeRef = useRef<HTMLDivElement>(null);
  const hiResQrRef = useRef<HTMLDivElement>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [showDownloadConfirm, setShowDownloadConfirm] = useState(false);
  // Member's own contact number -- printed on the back of the ID card.
  const [contactNumber, setContactNumber] = useState("");

  // The member's own contact number (printed on the ID card's back) loads once.
  useEffect(() => {
    if (!userId) return;
    fetch(`/membership-residents/${userId}?per_page=1`, {
      credentials: 'include', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setContactNumber(d.contact_number || ""); })
      .catch(() => {});
  }, [userId]);

  // Search and paging of the member's groups are done by the server (MembershipController::index, mine=<id>).
  const [totalItems, setTotalItems] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const membershipsSeq = useRef(0);
  const fetchMemberships = async () => {
    if (!userId) return;
    const seq = ++membershipsSeq.current;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ paged: '1', mine: String(userId), page: String(currentPage), per_page: String(itemsPerPage) });
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());
      const res = await fetch(`/api/memberships?${qs.toString()}`, {
        credentials: 'include', headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (seq !== membershipsSeq.current) return;
      if (body.meta.last_page < currentPage) { setCurrentPage(Math.max(1, body.meta.last_page)); return; }
      setAllMemberships(body.data ?? []);
      setTotalItems(body.meta.total);
      setLastPage(body.meta.last_page);
    } catch (err) {
      console.error('Failed to fetch memberships:', err);
      if (seq === membershipsSeq.current) setError(err instanceof Error ? err.message : t("memErrLoadMemberships"));
    } finally {
      if (seq === membershipsSeq.current) setLoading(false);
    }
  };
  const fetchMembershipsRef = useRef(fetchMemberships);
  fetchMembershipsRef.current = fetchMemberships;

  // A new search starts again from page 1.
  const prevSearchRef = useRef(searchQuery);
  useEffect(() => {
    if (prevSearchRef.current !== searchQuery) {
      prevSearchRef.current = searchQuery;
      if (currentPage !== 1) { setCurrentPage(1); return; }
    }
    const timer = setTimeout(() => fetchMembershipsRef.current(), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, searchQuery, currentPage]);

  const totalPages = Math.max(1, lastPage);
  const displayMemberships = allMemberships;

  const performDownloadQRCode = useCallback(async () => {
    setShowDownloadConfirm(false);
    // Only a confirmed download closes the card popup; Cancel leaves it open.
    setShowCardViewer(false);

    // Prefer the hidden hi-res QR so the printed card stays razor sharp;
    // fall back to the on-screen one.
    const qrCanvasEl = (hiResQrRef.current?.querySelector("canvas") ||
      qrCodeRef.current?.querySelector("canvas")) as HTMLCanvasElement | null;
    if (!qrCanvasEl) {
      setDownloadError(t("qrNotReadyError"));
      return;
    }

    const out = await renderMemberIdCard(qrCanvasEl, fullName || "—", userCode || "—", contactNumber, captainName);
    if (!out) {
      setDownloadError(t("qrImageFailedError"));
      return;
    }

    try {
      const link = document.createElement("a");
      link.download = `member-id-${userCode || "member"}.png`;
      link.href = out.toDataURL("image/png", 1.0);
      link.click();
      setDownloadSuccess(true);
    } catch (err) {
      console.error("Download failed:", err);
      setDownloadError(t("qrDownloadFailedError"));
    }
  }, [userCode, fullName, contactNumber, captainName, t]);

  // Live ID-card preview shown in the left panel.
  const [cardSides, setCardSides] = useState<{ front: string; back: string } | null>(null);
  const [showCardViewer, setShowCardViewer] = useState(false);
  useEffect(() => {
    if (!showCardViewer) return;
    // Esc closes the card popup, but not while the download confirmation is on top of it.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !showDownloadConfirm) setShowCardViewer(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showCardViewer, showDownloadConfirm]);
  useEffect(() => {
    if (!userId || !userCode || !fullName) { setCardSides(null); return; }
    let cancelled = false;
    // wait a frame so the hidden hi-res QR canvas has been painted
    const id = requestAnimationFrame(() => {
      const canvas = hiResQrRef.current?.querySelector("canvas") as HTMLCanvasElement | null;
      if (!canvas) return;
      renderMemberIdCardSides(canvas, fullName, userCode, contactNumber, captainName).then((out) => {
        if (!cancelled && out) {
          setCardSides({
            front: out.front.toDataURL("image/png", 1.0),
            back: out.back.toDataURL("image/png", 1.0),
          });
        }
      });
    });
    return () => { cancelled = true; cancelAnimationFrame(id); };
  }, [userId, userCode, fullName, loading, contactNumber, captainName]);

  const qrData = useMemo(() => {
    if (!userId || !userCode || !fullName) return null;
    // user_id is deliberately NOT in the QR; the scanner resolves by user_code.
    return JSON.stringify({ user_code: userCode, name: fullName });
  }, [userId, userCode, fullName]);

  const phoneTabs = (
    <MailBottomNav
      ariaLabel={t("myQrAndMemberships")}
      value={phoneTab}
      items={[
        { key: "qr", label: t("myQrCodeTab"), icon: QrCode, onSelect: () => setPhoneTab("qr") },
        { key: "memberships", label: t("myMembershipsTab"), icon: BadgeCheck, onSelect: () => setPhoneTab("memberships") },
      ]}
    />
  );

  if (loading || forceSkeleton) {
    // Mirrors the loaded layout class-for-class (same wrappers, gutter, sticky
    // column widths, spacing and card ratio) so every block sits exactly where
    // its real counterpart will land and nothing shifts when the data arrives.
    return (
      <div className="h-full dash-canvas p-4 max-sm:px-6 sm:p-8 flex flex-col max-sm:!pt-[calc(76px+1rem)]">
        {phoneTabs}
        <div className="flex-shrink-0 pb-6 max-sm:hidden">
          <div className="dash-card rep-plain rounded-[32px] p-5 sm:p-6">
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("myQrAndMemberships")}</h1>
            <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("qrPageSubtitle")}</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0" style={{ scrollbarGutter: "stable" }}>
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            {/* LEFT: ID panel */}
            <div className="w-full lg:w-[460px] lg:shrink-0 lg:sticky lg:top-4">
              <div className="flex flex-col items-center dash-card rounded-[28px] p-5 sm:p-6">
                <Skeleton className="aspect-[1011/638] w-full rounded-2xl" />
                <Skeleton className="mt-4 h-4 w-44" />
                <Skeleton className="mt-4 h-[50px] w-full rounded-full" />
              </div>
            </div>

            {/* RIGHT: search + count + cards */}
            <div className="w-full lg:flex-1 lg:min-w-0">
              <div className="dash-card rounded-[32px] p-4 sm:p-6">
                <div data-phone-filterbar>
                  <SearchBar
                    value={searchQuery}
                    onChange={setSearchQuery}
                    placeholder={t("searchMembershipsPlaceholder")}
                    dark
                  />
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3 flex-wrap">
                <p className="text-xs text-white/40">
                  0 {t("membershipsFoundCount")} — {t("showingLabel")} {itemsPerPage} {t("perPage")}
                </p>
              </div>
              <div className="mt-4 max-sm:min-h-[500px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {Array.from({ length: 6 }).map((_, k) => (
                    <Skeleton key={k} className="h-32 rounded-2xl" />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full dash-canvas p-5 max-sm:!pt-[calc(76px+1rem)]">
        <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 text-red-400">
          <p className="font-semibold">{t("errorLabel")}</p>
          <p className="text-sm mt-1">{error}</p>
          <button onClick={() => window.location.reload()} className="text-sm underline hover:text-red-300 mt-2">{t("retry")}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full dash-canvas p-4 max-sm:px-6 sm:p-8 flex flex-col max-sm:!pt-[calc(76px+1rem)]"> 
      {phoneTabs}
      {/* Fixed header: title + subtitle (desktop only; phones use the tabs above) */}
      <div className="flex-shrink-0 pb-6 max-sm:hidden">
        <div className="dash-card rep-plain rounded-[32px] p-5 sm:p-6">
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("myQrAndMemberships")}</h1>
          <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("qrPageSubtitle")}</p>
        </div>
      </div>

      {/* Body: side-by-side layout on lg+, stacked on mobile.
          - LEFT (lg): QR ID panel, sticky so it stays visible while cards scroll.
          - RIGHT: search + pagination + memberships grid.
          `scrollbarGutter: stable` reserves the scrollbar's width whether
          or not it's visible, so switching pages can't shift the columns. */}
      <div className="flex-1 overflow-y-auto min-h-0" style={{ scrollbarGutter: "stable" }}>
        <div className="flex flex-col lg:flex-row gap-6 items-start">

          {/* LEFT: QR panel -- on screen this shows ONLY the QR in a clean
              white tile. The full ID-card layout (dark navy, name, code,
              caption, footer) exists only in the downloaded PNG that
              `performDownloadQRCode` paints on an offscreen canvas.
              `qrCodeRef` wraps ONLY the QR tile so the download has a
              clean <canvas> to pull from. */}
          {showCardViewer && cardSides && (
            <Portal><div
              className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
             
            >
              <div onClick={(e) => e.stopPropagation()} className="w-full" style={{ maxWidth: "min(42rem, calc((100vh - 170px) * 1.585))" }}>
                {/* Click the card to turn it over (front <-> back). */}
                <IdCardFlip
                  frontUrl={cardSides.front}
                  backUrl={cardSides.back}
                  alt={fullName || "Member ID"}
                  title={t("clickToFlip")}
                  className="w-full"
                />
              </div>
              <div className="mt-6 flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setShowDownloadConfirm(true)}
                  className="group inline-flex min-w-[260px] items-center justify-center gap-4 rounded-full border border-[#3B5B8F] bg-[#3B5B8F] hover:bg-[#324F7E] pl-6 pr-1.5 py-1.5 text-base font-semibold !text-white transition-all duration-300 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md"
                >
                  {t("downloadQrCode")}
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 transition-colors duration-300 ease-out group-hover:bg-white/30">
                    <Download className="h-4 w-4 text-white" />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCardViewer(false)}
                  className="rounded-full bg-[#3B5B8F] hover:bg-[#324F7E] px-8 py-[11px] text-base font-bold text-white transition-colors"
                >
                  {t("closeLabel")}
                </button>
              </div>
            </div></Portal>
          )}

          <div className={`w-full lg:w-[460px] lg:shrink-0 lg:sticky lg:top-4 max-lg:order-1 ${phoneTab !== "qr" ? "max-sm:!hidden" : ""}`}>
            <p className="mb-4 mt-3 px-1 text-sm leading-relaxed text-white/55 sm:hidden">{t("qrTabDescription")}</p>
            <div className="flex flex-col items-center dash-card rounded-[28px] p-5 sm:p-6">
              {/* Hi-res QR, off-screen, used only to paint the ID card */}
              {qrData && (
                <div ref={hiResQrRef} aria-hidden="true" style={{ position: "absolute", left: -99999, top: 0, pointerEvents: "none" }}>
                  <QRCodeCanvas value={qrData} size={720} level="H" bgColor="#ffffff" fgColor="#052e16" includeMargin={true} />
                </div>
              )}

              {/* ID card preview -- the same image the Download button saves */}
              {qrData ? (
                cardSides ? (
                  /* Shows the front, turns to the back every 10s; click opens the pop-up. */
                  <IdCardFlip
                    frontUrl={cardSides.front}
                    backUrl={cardSides.back}
                    alt={fullName || "Member ID"}
                    autoFlip
                    intervalMs={10000}
                    onClick={() => setShowCardViewer(true)}
                    title={t("clickToViewFull")}
                    className="w-full"
                  />
                ) : (
                  <div className="w-full rounded-2xl bg-white/5 animate-pulse" style={{ aspectRatio: "1011 / 638" }} />
                )
              ) : (
                <div
                  className="flex w-full flex-col items-center justify-center rounded-2xl bg-white/5"
                  style={{ aspectRatio: "1011 / 638" }}
                >
                  <QrCode className="text-white/30" size={32} />
                  <p className="text-white/40 text-xs mt-1 text-center px-2">{t("unableToGenerateQr")}</p>
                </div>
              )}

              <p className="mt-4 text-xs text-white/45 text-center">
                {t("scanAtEvents")}
              </p>

              <button
                onClick={() => setShowDownloadConfirm(true)}
                disabled={!qrData}
                className={`group mt-4 inline-flex w-full items-center justify-center gap-3 rounded-full border pl-5 pr-1.5 py-1.5 text-[15px] font-semibold transition-all duration-500 ease-out ${
                  qrData
                    ? 'border-[#3B5B8F] bg-[#3B5B8F] !text-white hover:bg-[#324F7E] cursor-pointer'
                    : 'border-white/10 bg-white/10 text-white/30 cursor-not-allowed'
                }`}
              >
                {t("downloadQrCode")}
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-300 ease-out ${qrData ? '!bg-white/15 group-hover:!bg-white/25' : 'bg-white/10'}`}>
                  <Download className={`h-4 w-4 ${qrData ? '!text-white' : 'text-white/30'}`} />
                </span>
              </button>
            </div>
          </div>

          {/* RIGHT: search + pagination + membership cards.
              `min-h` on the grid region prevents the page height from
              changing when switching between pages with different card
              counts, which would otherwise cause the layout to jump. */}
          <div className={`w-full lg:flex-1 lg:min-w-0 lg:max-w-[736px] max-lg:contents ${phoneTab !== "memberships" ? "max-sm:!hidden" : ""}`}>
            {allMemberships.length > 0 && (
              <>
                <div className="max-lg:order-3 max-lg:w-full max-lg:-mt-3 max-sm:hidden">
                  <div className="gm-bar flex h-12 w-full items-center gap-3 rounded-full pl-4 pr-2">
                    <Search className="h-5 w-5 shrink-0" />
                    <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={t("searchMembershipsPlaceholder")} aria-label={t("searchMembershipsPlaceholder")} className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none" />
                    {searchQuery && (
                      <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear" className="gm-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full"><X className="h-4 w-4" /></button>
                    )}
                  </div>
                </div>
                <PhonePageSearch
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={t("searchMembershipsPlaceholder")}
                  recentKey="member-memberships"
                  resultCount={pageSwitching ? 0 : totalItems}
                />
                <h2 className="mt-5 flex items-center gap-2.5 font-display text-lg font-extrabold text-white max-lg:order-2 max-lg:mt-4 max-lg:w-full hidden">
                  <span className="h-5 w-1.5 rounded-full bg-gradient-to-b from-[#4FBEB0] to-[#F5C451]" />
                  {t("memberships")}
                </h2>
                <div className="mt-2 flex items-center justify-between gap-3 flex-wrap max-lg:order-4 max-lg:w-full max-lg:-mt-3 max-sm:!mt-4">
                  <p className="text-xs text-white/40">
                    {pageSwitching ? 0 : totalItems} {t("membershipsFoundCount")} — {t("showingLabel")} {itemsPerPage} {t("perPage")}
                  </p>
                  {totalPages > 1 && ((pageSwitching) ? <PagerSkeleton /> : (
                    <div className="flex items-center gap-2">
                      <button onClick={() => goToPage(p => Math.max(1, p - 1))} disabled={currentPage === 1}
                        className="h-8 w-8 dash-tile rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95">←</button>
                      <span className="h-8 w-8 rounded-full bg-[#3B5B8F] !text-white flex items-center justify-center text-sm font-bold">{currentPage}</span>
                      <button onClick={() => goToPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages}
                        className="h-8 w-8 dash-tile rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95">→</button>
                    </div>
                  ))}
                </div>
              </>
            )}

            <div className="mt-4 max-sm:min-h-[500px] max-lg:order-5 max-lg:w-full max-lg:-mt-3">
              {pageSwitching ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-32 rounded-2xl" />
                  ))}
                </div>
              ) : allMemberships.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 max-sm:py-10">
                  <svg className="w-16 h-16 max-sm:w-12 max-sm:h-12 text-white/15 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  <h3 className="text-base max-sm:text-[14px] font-normal text-white/70 mb-2">{t("noMembershipsYet")}</h3>
                  <p className="text-sm max-sm:text-[13px] text-white/40 text-center max-w-md px-4">{t("noMembershipsBody")}</p>
                  <div className="mt-5 text-[13px] max-sm:text-xs text-white/45 text-center px-4">{t("needAssistance")}</div>
                </div>
              ) : displayMemberships.length === 0 && searchQuery ? (
                <div className="flex flex-col items-center justify-center py-12 max-sm:py-8">
                  <svg className="w-16 h-16 text-white/15 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  <p className="text-white/50 text-sm max-sm:text-[13px]">{t("noMatchingMemberships")}</p>
                  <p className="text-white/30 text-xs mt-1">{t("tryDifferentSearch")}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[repeat(auto-fill,minmax(280px,360px))]">
                  {displayMemberships.map((m: any) => (
                    <div
                      key={m.id}
                      className="dash-card rounded-[22px] sm:rounded-[26px] overflow-hidden flex flex-col"
                    >
                      <div className="p-4 sm:p-6 flex-1">
                        <div className="flex items-start gap-3 sm:gap-4">
                          <span className="flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-[#A3C0BC] text-[#0F172A]">
                            <BadgeCheck className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                          </span>
                          <div className="min-w-0 flex-1 self-center">
                            <h2 className="text-[14px] sm:text-base font-bold leading-snug text-white break-words">
                              {highlightText(tc(m.name, language as any), searchQuery)}
                            </h2>
                          </div>
                        </div>
                        {m.description && (
                          <p className="mt-2.5 sm:mt-4 text-[13px] sm:text-sm leading-relaxed text-white/55 break-words">
                            {highlightText(tc(m.description, language as any), searchQuery)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showDownloadConfirm}
        icon={<Download size={40} />}
        title={t("confirmDownloadQrTitle")}
        body={t("confirmDownloadQrBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesDownload")}
        z={90}
        onCancel={() => setShowDownloadConfirm(false)}
        onConfirm={performDownloadQRCode}
        tone="brand"
      />

      <StatusModal open={!!downloadError} type="error" title={t("errorTitle")} message={downloadError || ""} okLabel={t("okLabel")} onClose={() => setDownloadError(null)} />
      <StatusModal open={downloadSuccess} type="success" title={t("successTitle")} message={t("qrCodeDownloadedSuccess")} okLabel={t("okLabel")} onClose={() => setDownloadSuccess(false)} />
    </div>
  );
}