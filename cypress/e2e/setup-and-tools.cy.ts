describe('Setup and browser tools', () => {
	it('recommends Cast for Stremio and lets the visitor start again', () => {
		cy.visit('/choose-your-setup');
		for (const choice of [
			'Stremio',
			'Real-Debrid',
			'An existing server or host',
			'Choose and play as I go',
		]) {
			cy.contains('button', choice).click();
			cy.contains('button', /^Next$/).click();
		}
		cy.contains('button', 'See my setup').click();
		cy.contains('DMM Cast → Stremio').should('be.visible');
		cy.contains('button', 'Reset').click();
		cy.contains('Where do you want to watch?').should('be.visible');
	});

	it('cleans an NZB locally and respects the archive password choice', () => {
		const xml = `<nzb><head><meta type="tag">private-tag</meta><meta type="password">archive-pass</meta></head>
			<file subject="&quot;example.mkv&quot; yEnc (1/1)" poster="qa" date="1234567890">
			<groups><group>alt.example</group></groups><segments>
			<segment bytes="739000" number="1">example@news</segment></segments></file></nzb>`;
		const saved: Blob[] = [];
		cy.visit('/anonymize-nzb');
		cy.window().then((win) => {
			cy.stub(win.URL, 'createObjectURL').callsFake((blob: Blob) => {
				saved.push(blob);
				return 'blob:fixture';
			});
			cy.stub(win.HTMLAnchorElement.prototype, 'click');
		});
		cy.get('input[type=file]').selectFile(
			{ contents: Cypress.Buffer.from(xml), fileName: 'example.nzb' },
			{ force: true }
		);
		cy.contains('button', /^Download$/).click();
		cy.get('input[type=checkbox]').uncheck();
		cy.contains('button', /^Download$/).click();
		cy.then(async () => {
			expect(saved).to.have.length(2);
			const [kept, removed] = await Promise.all(saved.map((blob) => blob.text()));
			for (const result of [kept, removed]) {
				expect(result).to.include('example@news');
				expect(result).not.to.include('private-tag');
			}
			expect(kept).to.include('archive-pass');
			expect(removed).not.to.include('archive-pass');
		});
	});
});
