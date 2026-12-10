import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";

import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { BrandProvider } from "@/contexts/BrandContext";
import { StreakProvider } from "@/hooks/useStreak";
import { PageTracking } from "@/hooks/usePageTracking";
import { ScrollToTop } from "@/components/ScrollToTop";
import { PageViewTracker } from "@/lib/analytics/usePageViews";
import CreditTopUpSuccessWatcher from "@/components/mvp/CreditTopUpSuccessWatcher";
import WelcomeActivationModal from "@/components/brand/WelcomeActivationModal";
import { useEffect } from "react";
import { captureUtmParams } from "@/lib/utmParams";



import { useBrandActivationReminders } from "@/hooks/useBrandActivationReminders";
import ErrorBoundary from "@/components/ErrorBoundary";
import CustomerRoute from "@/components/CustomerRoute";
import PaidRoute from "@/components/PaidRoute";
import BrandProfilesPage from "@/pages/BrandProfilesPage";
import BrandOnboardingPage from "@/pages/BrandOnboardingPage";
import AvatarProfilesPage from "@/pages/AvatarProfilesPage";
import FreeVideoVerifyPage from "@/pages/free/FreeVideoVerifyPage";
import CampaignEditorPage from "@/pages/editor/CampaignEditorPage";
import RunResultsPage from "@/pages/mvp/RunResultsPage";
import VideoEditorLibraryPage from "@/pages/mvp/VideoEditorLibraryPage";


import AdminRoute from "@/components/AdminRoute";
import BuilderRoute from "@/components/BuilderRoute";
import CreatorRoute from "@/components/CreatorRoute";

import Admin from "@/pages/Admin";
import AdminAudits from "@/pages/AdminAudits";
import AdminAnalytics from "@/pages/AdminAnalytics";
import AdminCreators from "@/pages/AdminCreators";
import AdminCreatorProgram from "@/pages/AdminCreatorProgram";
import AdminCreatorPayouts from "@/pages/AdminCreatorPayouts";

import AdminFuseCast from "@/pages/AdminFuseCast";
import AdminTemplateImport from "@/pages/AdminTemplateImport";
import AdminJuniorMedia from "@/pages/AdminJuniorMedia";
import JuniorSite from "@/pages/JuniorSite";
import AdminTemplateFactory from "@/pages/AdminTemplateFactory";
import AdminMerchandising from "@/pages/AdminMerchandising";
import AdminAdLinks from "@/pages/AdminAdLinks";
import AdminMessages from "@/pages/AdminMessages";
import AdminUsers from "@/pages/AdminUsers";
import AdminLeads from "@/pages/AdminLeads";

import AdminProductLaunchPrototype from "@/pages/AdminProductLaunchPrototype";


import AdminTemplates from "@/pages/AdminTemplates";
import FlowEmbed from "@/pages/FlowEmbed";

import GenerationStudio from "@/pages/GenerationStudio";
import BatchStudio from "@/pages/BatchStudio";
import BrandDropStudio from "@/pages/BrandDropStudio";
import MaddenAIStudio from "@/pages/maddenai/MaddenAIStudio";
import CinemaStudio from "@/pages/app/cinema/CinemaStudio";
import CinemaControlLab from "@/pages/app/cinema/CinemaControlLab";
import MaddenMediaStudio from "@/pages/app/madden-media/MaddenMediaStudio";
import CampaignDirector from "@/pages/app/campaign-director/CampaignDirector";
import CreatorProfile from "@/pages/app/creator/CreatorProfile";
import CreatorDashboard from "@/pages/app/creator/CreatorDashboard";
import CreatorPayouts from "@/pages/app/creator/CreatorPayouts";
import CreatorBankAccount from "@/pages/app/creator/CreatorBankAccount";
import EditCreatorProfile from "@/pages/app/creator/EditCreatorProfile";

import OutfitSwap from "@/pages/OutfitSwap";
import JewelrySwap from "@/pages/JewelrySwap";
import NanoRun from "@/pages/NanoRun";
import TemplateCanvas from "@/pages/TemplateCanvas";
import TemplateLab from "@/pages/TemplateLab";
import AboutPage from "@/pages/mvp/AboutPage";
import AccountPage from "@/pages/mvp/AccountPage";
import DeveloperApiKeysPage from "@/pages/mvp/DeveloperApiKeysPage";
import AuthPage from "@/pages/mvp/AuthPage";
import ReferralCapturePage from "@/pages/mvp/ReferralCapturePage";
import BillingPage from "@/pages/mvp/BillingPage";
import PaymentReturnPage from "@/pages/mvp/PaymentReturnPage";

import MembershipPage from "@/pages/mvp/MembershipPage";
import ContactPage from "@/pages/mvp/ContactPage";
import CreditPacksPage from "@/pages/mvp/CreditPacksPage";
import ChatGptPricingPage from "@/pages/mvp/ChatGptPricingPage";
import FaqPage from "@/pages/mvp/FaqPage";
import TermsPage from "@/pages/mvp/TermsPage";
import PrivacyPage from "@/pages/mvp/PrivacyPage";
import CreatorProgramPage from "@/pages/mvp/CreatorProgramPage";
import ProtectedRoute from "@/components/ProtectedRoute";
import CreatorProfileSetupPage from "@/pages/mvp/CreatorProfileSetupPage";
import CreatorInviteRedirectPage from "@/pages/mvp/CreatorInviteRedirectPage";
import CreatorApplyPage from "@/pages/mvp/CreatorApplyPage";
import CreatorsDirectoryPage from "@/pages/mvp/CreatorsDirectoryPage";
import CommunityPage from "@/pages/mvp/CommunityPage";
import ForgotPasswordPage from "@/pages/mvp/ForgotPasswordPage";
import HomePage from "@/pages/mvp/HomePage";
import TemplateDetailPage from "@/pages/mvp/TemplateDetailPage";
import TemplateBuildRedirectPage from "@/pages/mvp/TemplateBuildRedirectPage";
import NotFoundPage from "@/pages/mvp/NotFoundPage";
import ResetPasswordPage from "@/pages/mvp/ResetPasswordPage";
import TemplateStudioPage from "@/pages/mvp/TemplateStudioPage";
import CampaignLibraryPage from "@/pages/mvp/CampaignLibraryPage";
import CollectionsPage from "@/pages/mvp/CollectionsPage";
import PublicCollectionPage from "@/pages/mvp/PublicCollectionPage";
import NotificationsPage from "@/pages/mvp/NotificationsPage";
import CustomizeWorkflowPage from "@/pages/mvp/CustomizeWorkflowPage";
import ContestsPage from "@/pages/mvp/ContestsPage";
import Referrals from "@/pages/Referrals";
import CroPreviewPage from "@/pages/preview/CroPreviewPage";
import FuseOriginalsPreviewPage from "@/pages/preview/FuseOriginalsPreviewPage";
import NavPreviewPage from "@/pages/NavPreviewPage";
import OAuthConsentPage from "@/pages/OAuthConsentPage";

import CreatorOnboarding from "@/pages/app/creator/CreatorOnboarding";

const queryClient = new QueryClient();

/** Mounted once: creates deduplicated brand activation reminders. */
function BrandActivationReminders() {
  useBrandActivationReminders();
  return null;
}

function UtmCapture() {
  useEffect(() => {
    captureUtmParams();
  }, []);
  return null;
}

const App = () => (
  <ThemeProvider attribute="data-theme" defaultTheme="dark" enableSystem={false}>
  <QueryClientProvider client={queryClient}>
    <AuthProvider>


      <BrandProvider>
      <StreakProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <UtmCapture />
          <PageTracking />
          <ScrollToTop />

          <PageViewTracker />
          <CreditTopUpSuccessWatcher />
          <BrandActivationReminders />
          <WelcomeActivationModal />
          

          <ErrorBoundary>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/pricing" element={<BillingPage />} />
            <Route path="/welcome" element={<PaymentReturnPage />} />
            {/* Hidden, unlinked, noindex CRO preview. Public pages are untouched. */}
            <Route path="/preview/cro" element={<CroPreviewPage />} />
            {/* Unlinked on purpose — plan item 5, awaiting Kade before anything points at it. */}
            <Route path="/preview/fuse-originals" element={<FuseOriginalsPreviewPage />} />
            {/* Mega-nav draft. Unlinked; the real header in SiteShell is untouched. */}
            <Route path="/preview/nav" element={<NavPreviewPage />} />
            <Route path="/oauth/consent" element={<OAuthConsentPage />} />

            <Route path="/contact" element={<ContactPage />} />
            <Route path="/credits" element={<CreditPacksPage />} />
            <Route path="/chatgpt/pricing" element={<ChatGptPricingPage />} />
            <Route path="/faq" element={<FaqPage />} />
            <Route path="/contests" element={<ContestsPage />} />
            <Route
              path="/referrals"
              element={
                <CustomerRoute>
                  <Referrals />
                </CustomerRoute>
              }
            />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/creators" element={<CreatorProgramPage />} />
            <Route path="/creator/invite/:token" element={<CreatorInviteRedirectPage />} />
            <Route path="/creators/browse" element={<CreatorsDirectoryPage />} />
            <Route path="/community" element={<CommunityPage />} />
            <Route path="/creators/apply" element={<CreatorApplyPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/join/:code" element={<ReferralCapturePage />} />
            <Route path="/r/:code" element={<ReferralCapturePage />} />
            <Route path="/c/:slug" element={<PublicCollectionPage />} />
            <Route
              path="/app/collections"
              element={
                <CustomerRoute>
                  <CollectionsPage />
                </CustomerRoute>
              }
            />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            <Route
              path="/account"
              element={
                <CustomerRoute>
                  <AccountPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/account/developer"
              element={
                <CustomerRoute>
                  <DeveloperApiKeysPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/brand"
              element={
                <CustomerRoute>
                  <PaidRoute>
                    <BrandProfilesPage />
                  </PaidRoute>
                </CustomerRoute>
              }
            />
            <Route
              path="/app/brand/onboarding"
              element={
                <CustomerRoute>
                  <PaidRoute>
                    <BrandOnboardingPage />
                  </PaidRoute>
                </CustomerRoute>
              }
            />

            <Route
              path="/app/avatars"
              element={
                <CustomerRoute>
                  <AvatarProfilesPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/membership"
              element={
                <CustomerRoute>
                  <MembershipPage />
                </CustomerRoute>
              }
            />

            <Route path="/billing" element={<Navigate to="/pricing" replace />} />
            <Route path="/app/templates" element={<TemplateStudioPage />} />
            <Route path="/free/verify" element={<FreeVideoVerifyPage />} />
            <Route
              path="/app/runs/:runId"
              element={
                <CustomerRoute>
                  <RunResultsPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/video-editor"
              element={
                <CustomerRoute>
                  <VideoEditorLibraryPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/editor/:projectId"
              element={
                <CustomerRoute>
                  <CampaignEditorPage />
                </CustomerRoute>
              }
            />

            <Route
              path="/app/notifications"
              element={
                <CustomerRoute>
                  <NotificationsPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/campaigns"
              element={
                <CustomerRoute>
                  <CampaignLibraryPage />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/templates/customize/:forkId"
              element={
                <CustomerRoute>
                  <CustomizeWorkflowPage />
                </CustomerRoute>
              }
            />


            <Route path="/dashboard" element={<Navigate to="/app/templates" replace />} />
            <Route path="/templates" element={<Navigate to="/app/templates" replace />} />
            <Route path="/templates/:slug" element={<TemplateDetailPage />} />
            <Route path="/templates/:slug/build" element={<TemplateBuildRedirectPage />} />
            <Route path="/projects" element={<Navigate to="/app/templates" replace />} />
            <Route path="/projects/:projectId" element={<Navigate to="/app/templates" replace />} />
            <Route path="/app/jobs" element={<Navigate to="/app/templates" replace />} />
            <Route path="/app/jobs/:jobId" element={<Navigate to="/app/templates" replace />} />
            <Route path="/app/templates/run" element={<Navigate to="/app/templates" replace />} />
            <Route path="/app/templates/:slug" element={<Navigate to="/app/templates" replace />} />
            <Route path="/upload" element={<Navigate to="/" replace />} />

            <Route
              path="/app/flow/:flowId"
              element={
                <CustomerRoute>
                  <FlowEmbed />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/lab/templates"

              element={
                <BuilderRoute>
                  <TemplateLab />
                </BuilderRoute>
              }
            />
            <Route
              path="/app/lab/canvas"
              element={
                <BuilderRoute>
                  <TemplateCanvas />
                </BuilderRoute>
              }
            />
            <Route path="/maddenai" element={<MaddenAIStudio />} />
            <Route path="/maddenai/pro" element={<CustomerRoute><OutfitSwap /></CustomerRoute>} />
            <Route path="/maddenai/create" element={<CustomerRoute><GenerationStudio /></CustomerRoute>} />
            <Route path="/maddenai/outfit-swap" element={<Navigate to="/maddenai/pro" replace />} />
            <Route path="/app/lab/batch" element={<CustomerRoute><BatchStudio /></CustomerRoute>} />
            <Route path="/app/brand-drop" element={<CustomerRoute><BrandDropStudio /></CustomerRoute>} />
            <Route
              path="/app/lab/studio"
              element={
                <CustomerRoute>
                  <GenerationStudio />
                </CustomerRoute>
              }
            />
            {/*
              The v2 shell, rebuilt 2026-12-07. The first attempt was made the default and
              rolled back the same morning because it re-implemented a SUBSET of the controls.
              This one renders the identical `controlStack` constant the classic rail does, so
              it cannot be missing anything. It stays on a preview route until Kade says
              otherwise — the default is still classic, and flipping it is his call, not mine.
            */}
            <Route path="/preview/studio" element={<CustomerRoute><GenerationStudio variant="v2" /></CustomerRoute>} />
            {/* Escape hatch: the 12/07 default-flip had no way back. */}
            <Route path="/preview/studio-classic" element={<CustomerRoute><GenerationStudio variant="classic" /></CustomerRoute>} />
            {/*
              Jewelry Studio, Outfit Swap, Campaign Director and Brand Drop were BuilderRoute
              — admins, devs and invited creators only, so a paying customer who found them
              was redirected to /app/templates and the mega nav would have linked them at a
              wall. They are finished consumer tools that charge credits like any other, so
              they are CustomerRoute now: signed in and billed, same as the Image Studio.
              Cinema Studio and Madden Media Studio stay builder-gated on purpose.
            */}
            <Route
              path="/app/lab/retro"
              element={
                <CustomerRoute>
                  <GenerationStudio initialModel="retro-ps2" />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/lab/cinema"
              element={
                <BuilderRoute>
                  <CinemaStudio />
                </BuilderRoute>
              }
            />
            <Route
              path="/app/lab/cinema/control"
              element={
                <BuilderRoute>
                  <CinemaControlLab />
                </BuilderRoute>
              }
            />
            <Route
              path="/app/lab/madden-media"
              element={
                <BuilderRoute>
                  <MaddenMediaStudio />
                </BuilderRoute>
              }
            />
            <Route
              path="/app/lab/campaign-director"
              element={
                <CustomerRoute>
                  <CampaignDirector />
                </CustomerRoute>
              }
            />
            <Route

              path="/app/lab/outfit-swap"
              element={
                <CustomerRoute>
                  <OutfitSwap />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/lab/jewelry-swap"
              element={
                <CustomerRoute>
                  <JewelrySwap />
                </CustomerRoute>
              }
            />
            <Route
              path="/app/nano"
              element={
                <AdminRoute>
                  <NanoRun />
                </AdminRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <AdminRoute>
                  <Admin />
                </AdminRoute>
              }
            />
            <Route path="/s/:slug" element={<JuniorSite />} />
            <Route
              path="/admin/junior"
              element={
                <AdminRoute>
                  <AdminJuniorMedia />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/analytics"
              element={
                <AdminRoute>
                  <AdminAnalytics />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/templates"
              element={
                <AdminRoute>
                  <AdminTemplates />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/creators"
              element={
                <AdminRoute>
                  <AdminCreators />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/creator-payouts"
              element={
                <AdminRoute>
                  <AdminCreatorPayouts />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/creator-program"
              element={
                <AdminRoute>
                  <AdminCreatorProgram />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/fuse-cast"
              element={
                <AdminRoute>
                  <AdminFuseCast />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/audits"
              element={
                <AdminRoute>
                  <AdminAudits />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/developer"
              element={
                <AdminRoute>
                  <AdminAudits />
                </AdminRoute>
              }
            />
            <Route
              path="/admin/templates/import"
              element={
                <AdminRoute>
                  <AdminTemplateImport />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/templates/merchandising"
              element={
                <AdminRoute>
                  <AdminMerchandising />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/ad-links"
              element={
                <AdminRoute>
                  <AdminAdLinks />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/messages"
              element={
                <AdminRoute>
                  <AdminMessages />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/users"
              element={
                <AdminRoute>
                  <AdminUsers />
                </AdminRoute>
              }
            />

            <Route
              path="/admin/leads"
              element={
                <AdminRoute>
                  <AdminLeads />
                </AdminRoute>
              }
            />




            <Route
              path="/admin/experiments/product-launch"
              element={
                <AdminRoute>
                  <AdminProductLaunchPrototype />
                </AdminRoute>
              }
            />


            <Route
              path="/admin/templates/factory"
              element={
                <AdminRoute>
                  <AdminTemplateFactory />
                </AdminRoute>
              }
            />



            <Route
              path="/app/creator"
              element={
                <CreatorRoute>
                  <CreatorDashboard />
                </CreatorRoute>
              }
            />
            <Route
              path="/app/creator/payouts"
              element={
                <CreatorRoute>
                  <CreatorPayouts />
                </CreatorRoute>
              }
            />
            <Route
              path="/app/creator/bank"
              element={
                <CreatorRoute>
                  <CreatorBankAccount />
                </CreatorRoute>
              }
            />
            <Route
              path="/app/creator/welcome"
              element={
                <CreatorRoute>
                  <CreatorOnboarding />
                </CreatorRoute>
              }
            />
            <Route path="/creator/settings/edit" element={<EditCreatorProfile />} />
            <Route
              path="/creator/setup"
              element={
                <ProtectedRoute>
                  <CreatorProfileSetupPage />
                </ProtectedRoute>
              }
            />
            <Route path="/creator/:handle" element={<CreatorProfile />} />

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          </ErrorBoundary>
        </BrowserRouter>
      </TooltipProvider>
      </StreakProvider>
      </BrandProvider>
    </AuthProvider>
  </QueryClientProvider>
  </ThemeProvider>
);


export default App;
