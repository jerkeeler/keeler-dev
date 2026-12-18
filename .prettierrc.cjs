module.exports = {
  trailingComma: 'es5',
  semi: true,
  singleQuote: true,
  printWidth: 120,
  plugins: [require.resolve('prettier-plugin-astro')],
  // Must mirror compressHTML in astro.config.mjs, or reformatting changes rendered whitespace.
  astroCompressHTML: 'html',
  overrides: [
    {
      files: '*.astro',
      options: {
        parser: 'astro',
      },
    },
  ],
};
