import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// tsx compiles the client's JSX the classic way (React.createElement), which the Vite build does not need.
(globalThis as { React?: typeof React }).React = React;
const { StateMark } = await import('../../client/src/components/run/status');

const srOnly = (html: string) => /<span class="sr-only">([^<]*)<\/span>/.exec(html)?.[1];

test('a pipeline that never ran reads "Never run" to a screen reader', () => {
  assert.equal(srOnly(renderToStaticMarkup(React.createElement(StateMark, { state: null }))), 'Never run');
});

test('a queued pipeline still reads "Waiting"', () => {
  assert.equal(srOnly(renderToStaticMarkup(React.createElement(StateMark, { state: 'queued' }))), 'Waiting');
});
