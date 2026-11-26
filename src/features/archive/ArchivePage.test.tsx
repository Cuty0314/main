import {describe,expect,it,vi} from 'vitest'
import {render,screen} from '@testing-library/react'

vi.mock('../../lib/supabase',()=>({supabase:null}))
import {ArchivePage} from './ArchivePage'

describe('ArchivePage access and search',()=>{
 it('restricts archived records to administrators',()=>{
  render(<ArchivePage isAdmin={false}/>)
  expect(screen.getByText('El acceso al archivo está reservado a administradores.')).toBeInTheDocument()
 })
 it('shows date, record-type and text search filters to administrators',()=>{
  render(<ArchivePage isAdmin/>)
  expect(screen.getByRole('heading',{name:'Archivo histórico'})).toBeInTheDocument()
  expect(screen.getByLabelText('Desde')).toBeInTheDocument()
  expect(screen.getByLabelText('Hasta')).toBeInTheDocument()
  expect(screen.getByLabelText('Tipo de registro')).toBeInTheDocument()
  expect(screen.getByLabelText('Buscar')).toBeInTheDocument()
 })
})
