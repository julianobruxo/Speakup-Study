import type {
  BookSvgVariant,
  BookVocabularyItem,
  BookVocabularySet,
} from "../books/intro/types";

export interface SeasonalVocabularyPack extends BookVocabularySet {
  seasonId: string;
  badge: string;
  backTo: string;
}

function seasonalItem(
  id: string,
  en: string,
  pt: string,
  imageSlug: string,
  svgVariant: BookSvgVariant,
  emoji: string,
): BookVocabularyItem {
  return {
    id,
    en,
    pt,
    imageUrl: `/ui/seasonal/natal/${imageSlug}.png`,
    svgVariant,
    emoji,
  };
}

export const SEASONAL_VOCABULARY_PACKS: readonly SeasonalVocabularyPack[] = [
  {
    id: "natal",
    seasonId: "natal",
    badge: "Especial de Natal",
    title: "Vocabulário de Natal",
    subtitle: "20 palavras e expressões natalinas com flashcards ilustrados",
    backTo: "/",
    items: [
      seasonalItem("natal-christmas-tree", "Christmas tree", "Árvore de Natal", "christmas-tree", "home", "🎄"),
      seasonalItem("natal-santa-claus", "Santa Claus", "Papai Noel", "santa-claus", "greeting", "🎅"),
      seasonalItem("natal-gift-present", "Gift / Present", "Presente", "gift-present", "weekend", "🎁"),
      seasonalItem("natal-christmas-eve", "Christmas Eve", "Véspera de Natal", "christmas-eve", "calendar", "🌙"),
      seasonalItem("natal-baubles", "Baubles", "Bolas de Natal", "baubles", "home", "🔴"),
      seasonalItem("natal-ornament", "Ornament", "Enfeite de árvore", "ornament", "home", "⭐"),
      seasonalItem("natal-fairy-lights", "Fairy lights", "Pisca-pisca", "fairy-lights", "home", "✨"),
      seasonalItem("natal-wreath", "Wreath", "Guirlanda", "wreath", "home", "🌿"),
      seasonalItem("natal-stocking", "Stocking", "Meia de Natal", "stocking", "clothing", "🧦"),
      seasonalItem("natal-snowman", "Snowman", "Boneco de neve", "snowman", "weekend", "⛄"),
      seasonalItem("natal-reindeer", "Reindeer", "Rena", "reindeer", "weekend", "🦌"),
      seasonalItem("natal-sleigh", "Sleigh", "Trenó", "sleigh", "transport", "🛷"),
      seasonalItem("natal-gingerbread", "Gingerbread", "Biscoito de gengibre", "gingerbread", "food", "🍪"),
      seasonalItem("natal-christmas-dinner", "Christmas dinner", "Ceia de Natal", "christmas-dinner", "food", "🍗"),
      seasonalItem("natal-wrap-a-gift", "Wrap a gift", "Embrulhar um presente", "wrap-a-gift", "weekend", "🎀"),
      seasonalItem("natal-unwrap-a-gift", "Unwrap a gift", "Abrir / desembrulhar um presente", "unwrap-a-gift", "weekend", "📦"),
      seasonalItem("natal-decorate-the-tree", "Decorate the tree", "Montar / enfeitar a árvore", "decorate-the-tree", "weekend", "🎄"),
      seasonalItem("natal-make-a-wish", "Make a wish", "Fazer um pedido", "make-a-wish", "weekend", "🌠"),
      seasonalItem("natal-merry-christmas", "Merry Christmas!", "Feliz Natal!", "merry-christmas", "greeting", "🎄"),
      seasonalItem("natal-happy-holidays", "Happy Holidays!", "Boas festas!", "happy-holidays", "greeting", "🎉"),
    ],
  },
];

export function getSeasonalVocabularyPack(
  packId?: string,
): SeasonalVocabularyPack | undefined {
  if (!packId) return undefined;
  return SEASONAL_VOCABULARY_PACKS.find((pack) => pack.id === packId);
}
