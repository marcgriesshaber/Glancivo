# Generated fonts

`meter_font_digits_84.c` holds `0`–`9`, `%`, `-` and `:` for large percentages,
counts and durations. It is generated from LVGL's bundled `scripts/built_in_font/Montserrat-Medium.ttf`
(the face of the built-in Montserrat fonts; SIL Open Font License 1.1):

```sh
npx --yes lv_font_conv@1.5.3 --font Montserrat-Medium.ttf --size 84 --bpp 4 \
  --range 0x25,0x2D,0x30-0x3A --format lvgl --lv-include lvgl.h --no-compress \
  -o firmware/main/fonts/meter_font_digits_84.c
```

For `meter_font_euro_28.c`, use the same command with `--size 28 --range 0x20AC` and the matching output filename. The standard LVGL Montserrat subset lacks this symbol.
