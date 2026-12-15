import AccountGate from "./components/AccountGate";
import ErrorBoundary from "./components/ErrorBoundary";
import LoginPage from "./pages/LoginPage";
import TermsPage from "./pages/TermsPage";
import PrivacyPage from "./pages/PrivacyPage";
import HomePage from "./pages/HomePage";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { lazyWithRetry } from "./utils/lazyWithRetry";
import { getGrammarCourse } from "./content/data/grammarCourses";

const GrammarTopicsPage = lazyWithRetry(() => import("./pages/GrammarTopicsPage"), "grammar-topics");
const GrammarCoursePage = lazyWithRetry(() => import("./pages/GrammarCoursePage"), "grammar-course");
const LeaguePage = lazyWithRetry(() => import("./pages/LeaguePage"), "league");
const PracticeSessionPage = lazyWithRetry(() => import("./pages/PracticeSessionPage"), "practice-session");
const PracticeSetupPage = lazyWithRetry(() => import("./pages/PracticeSetupPage"), "practice-setup");
const ProfilePage = lazyWithRetry(() => import("./pages/ProfilePage"), "profile");
const ProgressPage = lazyWithRetry(() => import("./pages/ProgressPage"), "progress");
const ShopPage = lazyWithRetry(() => import("./pages/ShopPage"), "shop");
const BookGrammarTopicPage = lazyWithRetry(() => import("./pages/BookGrammarTopicPage"), "book-grammar-topic");
const BookIntroPage = lazyWithRetry(() => import("./pages/BookIntroPage"), "book-intro");
const BookIntroReviewPage = lazyWithRetry(() => import("./pages/BookIntroReviewPage"), "book-intro-review");
const BookVocabularyFlashcardsPage = lazyWithRetry(() => import("./pages/BookVocabularyFlashcardsPage"), "book-vocab-flashcards");
const BookVocabularyMemoryPage = lazyWithRetry(() => import("./pages/BookVocabularyMemoryPage"), "book-vocab-memory");
const BookVocabularyQuizPage = lazyWithRetry(() => import("./pages/BookVocabularyQuizPage"), "book-vocab-quiz");
const VocabularyCategoryPage = lazyWithRetry(() => import("./pages/VocabularyCategoryPage"), "vocab-category");
const VocabularyFlashcardPage = lazyWithRetry(() => import("./pages/VocabularyFlashcardPage"), "vocab-flashcard");
const VocabularyPage = lazyWithRetry(() => import("./pages/VocabularyPage"), "vocab-home");

export default function App() {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/termos" element={<TermsPage />} />
        <Route path="/privacidade" element={<PrivacyPage />} />
        <Route element={<AccountGate />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/estudar" element={<BookIntroPage section="gramatica" />} />
          <Route path="/praticar" element={<Navigate to="/estudar" replace />} />
          <Route path="/gramatica" element={<GrammarTopicsPage />} />
          <Route
            path="/gramatica/present_tobe"
            element={<PracticeSetupPage />}
          />
          <Route path="/gramatica/:topicId" element={<GrammarCoursePage />} />
          <Route
            path="/praticar/present_tobe/sessao"
            element={<PracticeSessionPage />}
          />
          <Route path="/vocabulario" element={<VocabularyPage />} />
          <Route
            path="/vocabulario/body/flashcards"
            element={<VocabularyFlashcardPage />}
          />
          <Route
            path="/vocabulario/:categoryId"
            element={<VocabularyCategoryPage />}
          />
          <Route path="/livro/intro/gramatica" element={<BookIntroPage section="gramatica" />} />
          <Route path="/livro/intro/gramatica/:topicId" element={<BookGrammarTopicPage />} />
          <Route path="/livro/intro/vocabulario" element={<BookIntroPage section="vocabulario" />} />
          <Route path="/livro/intro/revisao" element={<BookIntroReviewPage />} />
          <Route
            path="/livro/intro/vocabulario/:setId/flashcards"
            element={<BookVocabularyFlashcardsPage />}
          />
          <Route
            path="/livro/intro/vocabulario/:setId/memoria"
            element={<BookVocabularyMemoryPage />}
          />
          <Route
            path="/livro/intro/vocabulario/:setId/quiz"
            element={<BookVocabularyQuizPage />}
          />
          <Route
            path="/especial/:packId/flashcards"
            element={<BookVocabularyFlashcardsPage />}
          />
          <Route path="/loja" element={<ShopPage />} />
          <Route path="/progresso" element={<ProgressPage />} />
          <Route path="/liga" element={<LeaguePage />} />
          <Route path="/perfil" element={<ProfilePage />} />

          <Route path="/bem-vindo" element={<Navigate to="/" replace />} />
          <Route path="/tutorial" element={<Navigate to="/" replace />} />
          <Route path="/hub" element={<Navigate to="/" replace />} />
          <Route
            path="/estudar/:topic"
            element={<LegacyTopicRedirect />}
          />
          <Route
            path="/estudar/:topic/conteudo"
            element={<LegacyTopicRedirect />}
          />
          <Route
            path="/praticar/:topic"
            element={<LegacyTopicRedirect />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}

function LegacyTopicRedirect() {
  const { topic } = useParams();
  if (topic === "present_tobe") return <Navigate to="/gramatica/present_tobe" replace />;
  if (topic === "simple_past") return <Navigate to="/livro/intro/gramatica/simple-past" replace />;
  if (getGrammarCourse(topic)) return <Navigate to={`/gramatica/${topic}`} replace />;
  return <Navigate to="/gramatica" replace />;
}
