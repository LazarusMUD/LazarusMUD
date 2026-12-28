/*
 * The eight area colours (SYS-platform-beta/editor-map-build S3, owner s741: New Area = name + note + colour, eight that read
 * in every theme). Keys only: the engine stores the key (content.db editor_areas.colour), each theme draws its own shade
 * (editor.css --area-<key>). Shared so the op's check and the editor's swatches are one list.
 */
export const AREA_COLOURS = ["red", "orange", "yellow", "green", "teal", "blue", "violet", "pink"] as const;
export type AreaColour = (typeof AREA_COLOURS)[number];
