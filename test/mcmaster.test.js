import test from 'node:test';
import assert from 'node:assert/strict';
import {partNumberFromInput,mcmasterProductUrl,mcmasterSearchUrl,cadFormat,MAX_MCMASTER_CAD_BYTES} from '../src/mcmaster.js';

test('McMaster part numbers and links are canonical and limited to vendor host',()=>{
 assert.equal(partNumberFromInput(' 91251a537 '),'91251A537');
 assert.equal(partNumberFromInput('https://www.mcmaster.com/4936K451/?x=1'),'4936K451');
 assert.equal(mcmasterProductUrl('4936k451'),'https://www.mcmaster.com/4936K451');
 assert.throws(()=>partNumberFromInput('https://www.mcmaster.com.evil.org/4936K451'));
 assert.throws(()=>partNumberFromInput('https://evil.test/4936K451'));
 assert.throws(()=>partNumberFromInput('screws'));
});
test('Keyword searches stay on vendor domain, and downloads require CAD extensions',()=>{
 const url=new URL(mcmasterSearchUrl('socket head cap screws'));
 assert.equal(url.hostname,'www.mcmaster.com');
 assert.match(url.searchParams.get('searchQuery'),/socket head/);
 assert.equal(mcmasterSearchUrl('91251A537'),'https://www.mcmaster.com/91251A537');
 assert.equal(cadFormat('91251A537.STEP'),'step');
 assert.equal(cadFormat('product.X_T'),'x_t');
 assert.throws(()=>cadFormat('file.html'));
 assert.equal(MAX_MCMASTER_CAD_BYTES,50*1024*1024);
});
