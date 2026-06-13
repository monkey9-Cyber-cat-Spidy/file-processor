import pdfParse from 'pdf-parse';

interface ExtractTextResult {
  text_preview: string;
  pages: number;
}

export async function extractPdfText(buffer: Buffer): Promise<ExtractTextResult> {
  try {
    const data = await pdfParse(buffer);
    
    // Extract first 5000 characters for the preview
    const rawText = data.text || '';
    const text_preview = rawText.substring(0, 5000).replace(/\r/g, '').trim();

    return {
      text_preview,
      pages: data.numpages || 1
    };
  } catch (error) {
    console.error('pdf-parse failed:', error);
    throw new Error('Failed to extract text from PDF');
  }
}
