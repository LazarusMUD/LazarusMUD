import { useMemo } from "react";
import { useViewport } from "../../layout/useViewport.js";
import { useSkin } from "../../skins/index.js";
import type { Skin } from "../../skins/types.js";
import { bookSkin } from "../../skins/vellum/vellumSkin.js";
import { bookTextUpright } from "./phoneBook.js";
import { useVellumBook, useVellumState } from "./VellumProvider.js";

/**
 * Whether the book is in force here, and the Skin every surface opened from it reads (style guide §7.1 rule 6, owner s803): the
 * book's Skin while the book is on, the account skin otherwise. One rule for each character's book (CharacterView) and for the
 * dialogs the page draws over every book (TerminalPage: Characters, the leave asks), so neither keeps Original's look in the book.
 * vellum-retire-15: the book on a desktop, its phone form on a phone (upright; sideways since vellum-phone-landscape, owner s811).
 */
export function useBookSurfaceSkin(): { book: boolean; phone: boolean; phoneBook: boolean; upright: boolean; surfaceSkin: Skin } {
  const skin = useSkin();
  const viewport = useViewport();
  const phone = viewport.phone;
  const phoneBook = phone;
  const upright = bookTextUpright(phone, viewport.width, viewport.height);
  const book = useVellumBook(phone, phoneBook);
  const { pages } = useVellumState();
  const surfaceSkin = useMemo(() => (book ? bookSkin(skin, pages, upright) : skin), [book, skin, pages, upright]);
  return { book, phone, phoneBook, upright, surfaceSkin };
}
