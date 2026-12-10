import AccountGate from "./components/AccountGate";
import LoginPage from "./pages/LoginPage";
import TermsPage from "./pages/TermsPage";
import PrivacyPage from "./pages/PrivacyPage";
import { Navigate, Route, Routes, useParams } from "react-router-dom";

import GrammarTopicsPage from "./pages/GrammarTopicsPage";
import GrammarCoursePage from "./pages/GrammarCoursePage";
import HomePage from "./pages/HomePage";
import LeaguePage from "./pages/LeaguePage";
import PracticeSessionPage from "./pages/PracticeSessionPage";
import PracticeSetupPage from "./pages/PracticeSetupPage";
import ProfilePage from "./pages/ProfilePage";
import ProgressPage from "./pages/ProgressPage";
import ShopPage from "./pages/ShopPage";
import BookGrammarTopicPage from "./pages/BookGrammarTopicPage";
import BookIntroPage from "./pages/BookIntroPage";
import BookIntroReviewPage from "./pages/BookIntroReviewPage";
import BookVocabularyFlashcardsPage from "./pages/BookVocabularyFlashcardsPage";
import BookVocabularyMemoryPage from "./pages/BookVocabularyMemoryPage";
import BookVocabularyQuizPage from "./pages/BookVocabularyQuizPage";
import VocabularyCategoryPage from "./pages/VocabularyCategoryPage";
import VocabularyFlashcardPage from "./pages/VocabularyFlashcardPage";
import VocabularyPage from "./pages/VocabularyPage";
import { getGrammarCourse } from "./content/data/grammarCourses";

export default function App() {
  return (
    <>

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
    </>
  );
}

function LegacyTopicRedirect() {
  const { topic } = useParams();
  if (topic === "present_tobe") return <Navigate to="/gramatica/present_tobe" replace />;
  if (topic === "simple_past") return <Navigate to="/livro/intro/gramatica/simple-past" replace />;
  if (getGrammarCourse(topic)) return <Navigate to={`/gramatica/${topic}`} replace />;
  return <Navigate to="/gramatica" replace />;
}

